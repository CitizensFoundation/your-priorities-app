import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import ExcelJS from "exceljs";
import { LiveWorkflowsController } from "../controller.js";
import { WorkflowService } from "../workflowService.js";
import { HostDirectory, SecretBox } from "../secrets.js";
import { ModelGateway } from "../modelGateway.js";
import { AssetService } from "../assets.js";
import type { ConnectorService } from "../connectors.js";
import type { VmBrokerRegistry } from "../services/vmBrokerRegistry.js";
import { ForbiddenError } from "../services/errors.js";
import { WORKBOOK_SPEC_CONTENT_TYPE, XLSX_CONTENT_TYPE } from "../workbooks.js";
import { fixture, hostId, runId } from "./memoryStore.js";
import { fixtureModelsJson } from "./modelFixture.js";
import { YP_LIVE_WORKFLOW_VM_PROTOCOL } from "../contracts/index.js";

async function vmHttpFixture(t: TestContext) {
  const { store } = await fixture();
  const directory = await mkdtemp(
    path.join(tmpdir(), "workflow-workbook-http-"),
  );
  t.after(() => rm(directory, { recursive: true, force: true }));
  const token = "x".repeat(32);
  const service = new WorkflowService(
    store,
    { isConnected: () => false } as unknown as VmBrokerRegistry,
    new HostDirectory(
      JSON.stringify([
        { id: hostId, name: "fixture", rootPath: directory, token },
      ]),
    ),
    new SecretBox(Buffer.alloc(32, 7).toString("base64")),
    new ModelGateway(store, fixtureModelsJson),
    {} as ConnectorService,
  );
  const controller = new LiveWorkflowsController({
    service,
    assets: new AssetService(store, directory),
    groupChoices: async () => [],
    groupAccess: async (groupId, userId) => {
      if (groupId !== 1 || userId !== 10) throw new ForbiddenError();
      return { userId, admin: true };
    },
  });
  t.after(() => controller.close());
  await controller.ready;
  const app = express();
  app.use(express.json({ limit: "12mb" }));
  app.use((req, _res, next) => {
    req.user = { id: Number(req.headers["x-test-user"] ?? 10) };
    next();
  });
  app.use(controller.path, controller.router);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = (route: string, payload: unknown) =>
    fetch(`${base}/api/live-workflows/vm/${route}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
  return { base, store, post, service };
}

test("the resume event identifies the browser request before dispatch, independently of VM ownership", async (t) => {
  const { base, store, service } = await vmHttpFixture(t);
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    await tx.put("run", runId, { ...run, status: "paused", pauseUnconfirmed: false });
  });
  const resume = (resumeRequestId: string) => fetch(`${base}/api/live-workflows/groups/1/runs/${runId}/resume`, {
    method: "POST",
    headers: { origin: process.env.YP_LIVE_WORKFLOW_PUBLIC_ORIGIN ?? base, "content-type": "application/json" },
    body: JSON.stringify({ resumeRequestId }),
  });
  assert.equal((await resume("invalid")).status, 400);
  assert.deepEqual(await store.events(1, 0), []);
  const requestId = randomUUID();
  let event: YpWorkflowEvent | undefined;
  let preparation: unknown;
  service.broker.dispatchCommand = async ({ data }) => {
    event = (await store.events(1, 0)).find((entry) => entry.type === "run.resume");
    preparation = (data as { preparationId: unknown }).preparationId;
    return { data: { accepted: false, operation: "resume", runId, pauseConfirmed: true } };
  };
  assert.equal((await resume(requestId)).status, 409);
  assert.deepEqual(event?.data, { runId, resumeRequestId: requestId });
  assert.equal(typeof preparation, "string");
  assert.notEqual(preparation, requestId);
});

test("the VM can verify a pending resume only while that attempt still owns the run", async (t) => {
  const { post, store } = await vmHttpFixture(t);
  const preparationId = randomUUID();
  const check = async (id = preparationId) => {
    const response = await post(`groups/1/runs/${runId}/resume-check`, { preparationId: id });
    assert.equal(response.status, 200);
    return response.json();
  };
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    await tx.put("run", runId, { ...run, status: "running", preparationId, pendingResumeExecutionId: null });
    await tx.put("run-control", runId, { id: preparationId, operation: "resume", at: Date.now() });
  });
  assert.deepEqual(await check(), { current: true });
  assert.deepEqual(await check(randomUUID()), { current: false });
  await store.transact(1, (tx) =>
    tx.put("run-control", runId, { id: randomUUID(), operation: "pause", at: Date.now() }));
  assert.deepEqual(await check(), { current: false });
  await store.transact(1, async (tx) => {
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    delete run.pendingResumeExecutionId;
    delete run.preparationId;
    await tx.put("run", runId, { ...run, executionId: "newer" });
    await tx.remove("run-control", runId);
  });
  assert.deepEqual(await check(), { current: false });
});

test("the VM checks stop leases and preparation IDs against the active command", async (t) => {
  const { store, post } = await vmHttpFixture(t);
  const attemptId = randomUUID();
  const check = async (operation: string, id = attemptId) => {
    const response = await post(`groups/1/runs/${runId}/command-check`, { operation, attemptId: id });
    assert.equal(response.status, 200);
    return (await response.json() as { current: boolean }).current;
  };
  const stop = (operation: "pause" | "cancel", verifyWithPause = false, age = 0) =>
    store.transact(1, async (tx) => {
      tx.state.activeRunId = runId;
      const run = (await tx.get<YpWorkflowRun>("run", runId))!;
      await tx.put("run", runId, { ...run, status: operation === "pause" || verifyWithPause ? "paused" : "cancelled" });
      await tx.put("run-control", runId, { id: attemptId, operation, verifyWithPause, at: Date.now() - age });
    });
  await stop("pause");
  assert.equal(await check("pause"), true);
  assert.equal(await check("pause", randomUUID()), false);
  assert.equal(await check("cancel"), false);
  await stop("pause", false, 300_001);
  assert.equal(await check("pause"), false);
  await stop("cancel");
  assert.equal(await check("cancel"), true);
  assert.equal(await check("pause"), false);
  await stop("cancel", true);
  assert.equal(await check("pause"), true);
  assert.equal(await check("cancel"), false);
  await store.transact(1, async (tx) => {
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    await tx.remove("run-control", runId);
    await tx.put("run", runId, { ...run, status: "queued", preparationId: attemptId });
  });
  assert.equal(await check("prepare"), true);
  assert.equal(await check("prepare", randomUUID()), false);
  await store.transact(1, async (tx) => {
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    await tx.put("run", runId, { ...run, status: "running", pendingResumeExecutionId: null });
    await tx.put("run-control", runId, {
      id: attemptId, at: Date.now(), operation: "resume", rebuilding: true,
    });
  });
  assert.equal(await check("prepare"), true);
  assert.equal(await check("resume"), false);
  await store.transact(1, async (tx) => { tx.state.activeRunId = null; });
  assert.equal(await check("prepare"), false);
});

test("nested artifact paths cannot drop or replace the originating run ID", async (t) => {
  const { post, store } = await vmHttpFixture(t);
  const other = randomUUID();
  for (const name of ["reports/summary.csv", `reports/${other}-summary.csv`, "reports\\summary.csv"]) {
    const body = {
      id: randomUUID(), nodeId: "analyze", name, artifactRunId: other,
      contentType: "text/csv", content: "A,B\n1,2",
    };
    const upload = () => post(`groups/1/runs/${runId}/artifact`, body);
    const response = await upload();
    assert.equal(response.status, 200);
    const asset = await response.json() as YpWorkflowAsset;
    assert.equal(asset.artifactRunId, runId);
    assert.equal(asset.name, `${runId}-${path.win32.basename(name)}`);
    assert.deepEqual(await store.transact(1, (tx) => tx.get("asset", asset.id)), asset);
    assert.deepEqual(await (await upload()).json(), asset);
  }
});

test("legacy shutdown requires an authenticated offline heartbeat before pausing a resumed execution", async (t) => {
  const { store, post } = await vmHttpFixture(t);
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    await tx.put("run", runId, { ...run, executionId: "resumed", requiresRecoveryExecutionId: true });
  });
  const read = () => store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", runId));
  const heartbeat = (status: string, vmHostId = hostId) => post("events", {
    protocol: YP_LIVE_WORKFLOW_VM_PROTOCOL, messageType: "vm.heartbeat", data: { vmHostId, status },
  });
  const event = await post(`groups/1/runs/${runId}/events`, {
    type: "run.recovered", data: {}, key: "legacy-shutdown",
  });
  assert.equal(event.status, 200);
  assert.equal((await heartbeat("available")).status, 200);
  assert.equal((await heartbeat("offline", randomUUID())).status, 403);
  assert.equal((await read())?.status, "running");
  assert.equal((await heartbeat("offline")).status, 200);
  assert.equal((await read())?.status, "paused");
  assert.notEqual((await read())?.pauseUnconfirmed, false);
});

test("VM workbook artifacts become private downloadable Excel files with checksums, quota accounting and retry deduplication", async (t) => {
  const { base, store, post } = await vmHttpFixture(t);
  const body = {
    id: randomUUID(),
    nodeId: "analyze",
    name: "skills-first.xlsx",
    contentType: WORKBOOK_SPEC_CONTENT_TYPE,
    content: JSON.stringify({
      version: 1,
      sheets: [
        {
          name: "Results",
          rows: [
            ["Title code", "Text"],
            ["00042", "=SUM(1,2)"],
          ],
          widths: [20, 40],
          headerRows: 1,
        },
      ],
    }),
  };
  const upload = (payload: unknown = body) => post(`groups/1/runs/${runId}/artifact`, payload);
  const response = await upload();
  assert.equal(response.status, 200);
  const asset = (await response.json()) as YpWorkflowAsset;
  assert.equal(asset.contentType, XLSX_CONTENT_TYPE);
  assert.equal(asset.artifactRunId, runId);
  const replay = await upload();
  assert.equal(replay.status, 200);
  assert.equal(((await replay.json()) as YpWorkflowAsset).id, asset.id);
  const download = await fetch(
    `${base}/api/live-workflows/groups/1/assets/${asset.id}`,
  );
  assert.equal(download.status, 200);
  const bytes = Buffer.from(await download.arrayBuffer());
  assert.equal(bytes.length, asset.bytes);
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    asset.checksum,
  );
  assert.equal(
    await store.transact(1, async (tx) => tx.state.storedBytes),
    bytes.length,
  );
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
  assert.equal(workbook.getWorksheet("Results")!.getCell("A2").value, "00042");
  assert.equal(
    workbook.getWorksheet("Results")!.getCell("B2").type,
    ExcelJS.ValueType.String,
  );
  const denied = await fetch(
    `${base}/api/live-workflows/groups/1/assets/${asset.id}`,
    { headers: { "x-test-user": "99" } },
  );
  assert.equal(denied.status, 403);
  assert.equal(
    (await upload({ ...body, id: randomUUID(), resultPart: 0 })).status,
    400,
  );
  assert.equal(
    (await upload({ ...body, id: randomUUID(), name: "bad.json" })).status,
    400,
  );
  assert.equal(
    (await upload({ ...body, id: randomUUID(), content: "{}" })).status,
    400,
  );
});
