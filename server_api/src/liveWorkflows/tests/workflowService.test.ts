import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { builtinProcessingModels } from "../modelCatalog.js";
import { ConnectorService } from "../connectors.js";
import { hostId, runId } from "./memoryStore.js";
import { workflowFixture as setup } from "./workflowFixture.js";
import { VmBrokerRegistry } from "../services/vmBrokerRegistry.js";
import { HostRegistrar } from "../vm/host/hostRegistrar.js";
import type { WorkflowService } from "../workflowService.js";
import {
  workflowCommandTimeoutMs,
  workflowPreparationTimeoutMs,
} from "../runner/modelLimits.js";
import type WebSocket from "ws";
import {
  VmSessionTurnStartPayloadSchema,
  YP_LIVE_WORKFLOW_VM_PROTOCOL,
  type CodexAuthMaterial,
} from "../contracts/index.js";
import { codexAuthMaterialFingerprintSha256 } from "../vm/codex/codexAuthMaterial.js";
import { randomUUID } from "node:crypto";
import { fingerprint } from "../schemas.js";
import { assistantSettings } from "../modelDefaults.js";
import { turnStartParams } from "../vm/codex/appServerRequests.js";
import { resolveAuthEnvironment } from "../vm/codex/codexAuth.js";
import type { VmSessionStartPayload } from "../contracts/index.js";
import { skillsFirstPackage, type PackageSnapshot } from "../packages.js";
import { packageManifest } from "../runner/packageContract.js";
import { loadAgent } from "./skillsFirstFixture.js";

test("historical views follow the frozen source across workspace revisions and compatible upgrades", async () => {
  const { service, store } = await setup();
  const manifest = packageManifest((await skillsFirstPackage()).files);
  const historical = {
    ...manifest.view!,
    component: "historical",
    label: "Archive",
    stages: ["analyze"],
  };
  await store.transact(1, async (tx) => {
    const original = (await tx.get<YpWorkflowRun>("run", runId))!;
    for (const [hash, version, view] of [
      ["original", manifest.version, historical],
      ["compatible", "1.4.1", undefined],
      ["incompatible", "0.0.2", undefined],
      ["legacy-view", "1.4.1", "table"],
    ] as const) {
      const id = randomUUID();
      await tx.put("source", hash, {
        files: {
          "manifest.json": JSON.stringify({ ...manifest, version, view }),
        },
      });
      await tx.put("run", id, { ...original, id, sourceHash: hash });
    }
  });
  for (const current of [undefined, manifest.view, "table"]) {
    await store.transact(1, (tx) =>
      tx.put("workspace", "manifest", { ...manifest, view: current }),
    );
    const result = await service.snapshot(1, { userId: 10, admin: true });
    assert.ok(result.runs.some((run) => run.sourceHash === "legacy-view"));
    assert.deepEqual(result.packageViewsBySource, {
      original: historical,
      compatible: manifest.view,
    });
    assert.equal(result.packageView, undefined);
  }
});

test("historical views survive a broken installed package while fresh loads reject it", async (t) => {
  const { store, service } = await setup();
  const seed = await skillsFirstPackage();
  const manifest = packageManifest(seed.files);
  await store.transact(1, async (tx) => {
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    await tx.put("seed", "initial", seed);
    await tx.put("source", run.sourceHash, seed);
  });
  const previous = process.env.YP_LIVE_WORKFLOW_PACKAGE_ROOT;
  const root = await mkdtemp(path.join(tmpdir(), "yp-view-install-"));
  t.after(async () => {
    if (previous === undefined)
      delete process.env.YP_LIVE_WORKFLOW_PACKAGE_ROOT;
    else process.env.YP_LIVE_WORKFLOW_PACKAGE_ROOT = previous;
    await rm(root, { recursive: true, force: true });
  });
  const installation = path.join(root, manifest.id);
  await mkdir(installation);
  await writeFile(
    path.join(installation, "graph.json"),
    seed.files["graph.json"],
  );
  process.env.YP_LIVE_WORKFLOW_PACKAGE_ROOT = root;
  for (const [text, name] of [
    ["{", "SyntaxError"],
    [JSON.stringify({ ...manifest, view: "table" }), "ZodError"],
  ]) {
    await writeFile(path.join(installation, "manifest.json"), text);
    const snapshot = await service.snapshot(1, { userId: 10, admin: true });
    const run = snapshot.runs.find((r) => r.id === runId)!;
    assert.deepEqual(
      snapshot.packageViewsBySource?.[run.sourceHash],
      manifest.view,
    );
    await assert.rejects(skillsFirstPackage, { name });
  }
  const filename = path.join(installation, "manifest.json");
  await rm(filename);
  await mkdir(filename);
  const snapshot = await service.snapshot(1, { userId: 10, admin: true });
  const run = snapshot.runs.find((r) => r.id === runId)!;
  assert.deepEqual(snapshot.packageViewsBySource?.[run.sourceHash], manifest.view);
  await assert.rejects(skillsFirstPackage);
});

test("new workspaces default both models to Luna; changing Codex leaves agent selections and materialized source intact", async () => {
  const commands: { messageType: string; data: Record<string, unknown> }[] = [];
  const { store, service } = await setup(async (command) => {
    commands.push(command);
    return {};
  });
  const state = await service.create(
    2,
    { userId: 10, admin: true },
    {
      packageId: "skills-first",
      hostId,
      operatorIds: [],
      budgetMicros: 2_000_000,
    },
  );
  assert.equal(state.config.codexModel, "gpt-6-luna");
  assert.equal(state.config.codexReasoningEffort, "max");
  assert.equal(
    (await service.snapshot(2, { userId: 10, admin: true })).assistantName,
    "Skills First Assistant",
  );
  assert.ok(
    state.graph.nodes
      .filter((node) => node.kind === "agent")
      .every((node) => node.models.default === "gpt-6-luna"),
  );
  const seed = (await store.transact(2, (tx) =>
    tx.get<PackageSnapshot>("seed", "initial"),
  ))!;
  assert.deepEqual(JSON.parse(seed.files["graph.json"]), state.graph);
  assert.equal(seed.hash, fingerprint(seed.files));
  const materialization = commands.find(
    (command) => command.messageType === "workspace.prepare",
  )!.data.materialization as { files: { path: string; content: string }[] };
  assert.equal(
    materialization.files.find((file) => file.path === "package/graph.json")!
      .content,
    seed.files["graph.json"],
  );
  await service.configure(
    2,
    { userId: 10, admin: true },
    { ...state.config, codexModel: "gpt-6-sol" },
  );
  const updated = await store.transact(2, async (tx) => tx.state);
  assert.equal(updated.config.codexModel, "gpt-6-sol");
  assert.deepEqual(updated.graph, state.graph);
});
test("operator takeover terminates the prior session and serializes competing claims", async () => {
  let finish!: () => void, entered!: () => void;
  const starting = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const { store, service } = await setup(async (command) => {
    assert.equal(command.messageType, "session.terminate");
    entered();
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    return {};
  });
  await store.transact(1, async (tx) => {
    tx.state.sessionId = runId;
    await tx.put("session", runId, {
      id: runId,
      ownerId: 10,
      status: "ready",
      active: true,
    });
  });
  await assert.rejects(
    service.claim(1, { userId: 11, admin: true }, false),
    /explicit takeover/,
  );
  const takeover = service.claim(1, { userId: 11, admin: true }, true);
  await starting;
  await assert.rejects(
    service.claim(1, { userId: 12, admin: true }, true),
    /transition/,
  );
  finish();
  await takeover;
  const state = await store.transact(1, async (tx) => tx.state);
  assert.equal(state.operator?.userId, 11);
  assert.equal(state.sessionId, null);
  await assert.rejects(
    store.transact(1, async (tx) =>
      service.requireOperator(tx, { userId: 10, admin: false }),
    ),
    /operator/,
  );
});

function authMaterial(token: string): CodexAuthMaterial {
  return {
    format: "codex_home_files_v1",
    files: [
      {
        path: "auth.json",
        dataBase64: Buffer.from(
          JSON.stringify({
            auth_mode: "chatgpt",
            tokens: { access_token: token, refresh_token: "fixture-refresh" },
          }),
        ).toString("base64"),
      },
    ],
  };
}
function loginReply(command: {
  messageType: string;
  data: Record<string, unknown>;
}) {
  const { commandId, authProfileId, vmHostId, rootPath } = command.data;
  const completing = command.messageType === "codex.auth.login.complete";
  return {
    ok: true,
    protocol: YP_LIVE_WORKFLOW_VM_PROTOCOL,
    messageType: completing
      ? "codex.auth.login.completed"
      : "codex.auth.login.started",
    commandId,
    ts: new Date().toISOString(),
    data: {
      ok: true,
      commandId,
      authProfileId,
      vmHostId,
      rootPath,
      loginId: "fixture-login",
      ...(completing
        ? { account: null, authMaterial: authMaterial("fixture-access") }
        : {
            loginType: "chatgptDeviceCode",
            verificationUrl: "https://example.invalid/device",
            userCode: "FIXTURE-CODE",
          }),
    },
  };
}
type StoredAccount = {
  id: string;
  userId: number;
  sealed: string;
  loginId?: string;
  operation?: unknown;
  fingerprint: string;
  authMode?: "chatgpt" | "api-key";
};

test("API-key login encrypts per-user credentials, exposes only mode, and delivers them explicitly to Codex", async () => {
  const key = "sk-fake-user-key-for-unit-tests";
  let sessionAuth: VmSessionStartPayload["auth"];
  const { store, service } = await setup(async (command) => {
    if (command.messageType === "session.start") {
      sessionAuth = command.data.auth as VmSessionStartPayload["auth"];
      throw new Error("Stop at VM auth boundary");
    }
    return {};
  });
  const actor = { userId: 10, admin: false };
  await assert.rejects(
    service.connectApiKey(1, { userId: 99, admin: false }, { apiKey: key }),
    /Forbidden/,
  );
  await assert.rejects(service.connectApiKey(1, actor, { apiKey: "bad" }));
  assert.deepEqual(await service.connectApiKey(1, actor, { apiKey: key }), {
    connected: true,
  });
  const stored = (await store.transact(1, (tx) =>
    tx.get<StoredAccount>("account", "10"),
  ))!;
  assert.ok(!JSON.stringify(stored).includes(key));
  assert.deepEqual(
    service.secrets.open(stored.sealed, `account:10:${stored.id}`),
    { apiKey: key },
  );
  assert.throws(() =>
    service.secrets.open(stored.sealed, `account:11:${stored.id}`),
  );
  const snapshot = await service.snapshot(1, actor);
  assert.equal(snapshot.codexAuthMode, "api-key");
  assert.equal(snapshot.chatgptConnected, false);
  assert.equal(
    (await service.snapshot(1, { userId: 11, admin: true })).codexAuthMode,
    null,
  );
  assert.ok(!JSON.stringify(snapshot).includes(key));
  assert.ok(!JSON.stringify(await store.events(1, 0)).includes(key));
  await assert.rejects(
    service.ensureSession(1, actor),
    /Stop at VM auth boundary/,
  );
  assert.equal(sessionAuth?.authMode, "openai_api_key");
  assert.equal(resolveAuthEnvironment(sessionAuth, {}).apiKey, key);
  await store.transact(1, (tx) =>
    tx.put("thread", "10", { id: "old-key-thread" }),
  );
  await service.disconnect(1, actor);
  assert.equal((await service.snapshot(1, actor)).codexAuthMode, null);
  assert.equal(
    await store.transact(1, (tx) => tx.get("thread", "10")),
    undefined,
  );
});

test("API-key replacement fences takeover, retains previous key on failure, and clears the old thread on success", async () => {
  let entered!: () => void, finish!: () => void;
  let fail = true;
  const stopping = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const { store, service } = await setup(async (command) => {
    assert.equal(command.messageType, "session.terminate");
    entered();
    if (fail) {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      throw new Error("VM unavailable");
    }
    return {};
  });
  const actor = { userId: 10, admin: false };
  const oldKey = "sk-old-fake-key-for-unit-tests";
  const newKey = "sk-new-fake-key-for-unit-tests";
  await service.connectApiKey(1, actor, { apiKey: oldKey });
  const previous = (await store.transact(1, (tx) =>
    tx.get<StoredAccount>("account", "10"),
  ))!;
  await store.transact(1, async (tx) => {
    tx.state.sessionId = runId;
    await tx.put("session", runId, {
      id: runId,
      ownerId: 10,
      status: "ready",
      active: true,
    });
    await tx.put("thread", "10", { id: "old-thread" });
  });
  const replacement = service.connectApiKey(1, actor, { apiKey: newKey });
  await stopping;
  await assert.rejects(
    service.claim(1, { userId: 11, admin: true }, true),
    /transition/,
  );
  await assert.rejects(
    service.connectApiKey(1, actor, { apiKey: newKey }),
    /pending account/,
  );
  await assert.rejects(service.login(1, actor), /pending account/);
  await assert.rejects(service.disconnect(1, actor), /in progress/);
  finish();
  await assert.rejects(replacement, /VM unavailable/);
  const retained = (await store.transact(1, (tx) =>
    tx.get<StoredAccount>("account", "10"),
  ))!;
  assert.equal(retained.sealed, previous.sealed);
  assert.equal(retained.operation, undefined);
  fail = false;
  await service.connectApiKey(1, actor, { apiKey: newKey });
  const updated = (await store.transact(1, (tx) =>
    tx.get<StoredAccount>("account", "10"),
  ))!;
  assert.notEqual(updated.id, previous.id);
  assert.deepEqual(
    service.secrets.open(updated.sealed, `account:10:${updated.id}`),
    { apiKey: newKey },
  );
  assert.equal((await service.snapshot(1, actor)).workspace.sessionId, null);
  assert.equal(
    await store.transact(1, (tx) => tx.get("thread", "10")),
    undefined,
  );
});

test("a pending device login is retryable and successful completion encrypts credentials without logging them", async () => {
  let pending = true;
  const { store, service } = await setup(async (command) => {
    if (command.messageType === "codex.auth.login.complete" && pending)
      throw new Error("Login pending");
    return loginReply(command);
  });
  const actor = { userId: 10, admin: false };
  assert.deepEqual(await service.login(1, actor), {
    verificationUrl: "https://example.invalid/device",
    userCode: "FIXTURE-CODE",
  });
  await assert.rejects(service.completeLogin(1, actor), /Login pending/);
  const waiting = (await store.transact(1, (tx) =>
    tx.get<StoredAccount>("account", "10"),
  ))!;
  assert.equal(waiting.operation, undefined);
  assert.equal(waiting.loginId, "fixture-login");
  pending = false;
  assert.deepEqual(await service.completeLogin(1, actor), { connected: true });
  const connected = (await store.transact(1, (tx) =>
    tx.get<StoredAccount>("account", "10"),
  ))!;
  assert.equal(connected.loginId, undefined);
  assert.equal(connected.operation, undefined);
  assert.deepEqual(
    service.secrets.open(connected.sealed, `account:10:${connected.id}`),
    authMaterial("fixture-access"),
  );
  assert.equal(
    connected.fingerprint,
    codexAuthMaterialFingerprintSha256(authMaterial("fixture-access")),
  );
  const publicEvents = JSON.stringify(await store.events(1, 0));
  assert.ok(
    !publicEvents.includes("fixture-access") &&
      !publicEvents.includes("dataBase64"),
  );
});

test("account completion blocks competing takeover and stale credential refreshes cannot replace a new login", async () => {
  let release!: () => void, entered!: () => void;
  const completing = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const commands: string[] = [];
  const { store, service } = await setup(async (command) => {
    commands.push(command.messageType);
    if (command.messageType === "codex.auth.login.complete") {
      entered();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    return command.messageType === "session.terminate"
      ? {}
      : loginReply(command);
  });
  const actor = { userId: 10, admin: false };
  await service.login(1, actor);
  await store.transact(1, async (tx) => {
    tx.state.sessionId = runId;
    await tx.put("session", runId, {
      id: runId,
      ownerId: 10,
      status: "ready",
      active: true,
    });
    await tx.put("thread", "10", { id: "prior-account-thread" });
  });
  const completion = service.completeLogin(1, actor);
  await completing;
  try {
    await assert.rejects(
      service.claim(1, { userId: 11, admin: true }, true),
      /transition/,
    );
    await assert.rejects(
      service.completeLogin(1, actor),
      /pending account operation/,
    );
  } finally {
    release();
  }
  await completion;
  assert.ok(commands.includes("session.terminate"));
  assert.equal(await store.transact(1, async (tx) => tx.state.sessionId), null);
  assert.equal(
    await store.transact(1, (tx) => tx.get("thread", "10")),
    undefined,
  );
  assert.equal(
    await store.transact(1, (tx) => tx.get("lease", "transition")),
    undefined,
  );
  const connected = (await store.transact(1, (tx) =>
    tx.get<StoredAccount>("account", "10"),
  ))!;
  await service.ingestAuth(hostId, {
    vmHostId: hostId,
    sessionId: runId,
    authProfileId: connected.id,
    baseFingerprintSha256: codexAuthMaterialFingerprintSha256(
      authMaterial("old-account"),
    ),
    currentFingerprintSha256: codexAuthMaterialFingerprintSha256(
      authMaterial("stale-refresh"),
    ),
    authMaterial: authMaterial("stale-refresh"),
    updatedAt: new Date().toISOString(),
  });
  assert.deepEqual(
    await store.transact(1, (tx) => tx.get("account", "10")),
    connected,
  );
});

async function approvalFixture() {
  const { store, service } = await setup();
  const graph = (await store.transact(1, async (tx) => tx.state)).graph;
  const files: Record<string, string> = {
    "manifest.json": JSON.stringify({
      id: "fixture",
      name: "Fixture",
      version: "1",
      runtime: "yp-live-workflow-v1",
      instructions: "AGENTS.md",
      graph: "graph.json",
    }),
    "graph.json": JSON.stringify(graph),
    "AGENTS.md": "Fixture instructions",
    "source/analysis.ts":
      "export async function run(_context: unknown, input: unknown) { return input; }",
  };
  const runtimeImage = `sha256:${"a".repeat(64)}`;
  const sent: { messageType: string; data: Record<string, unknown> }[] = [];
  service.broker.dispatchCommand = async (command) => {
    if (command.messageType === "workflow.snapshot")
      return { data: { files: structuredClone(files), runtimeImage } };
    if (command.messageType === "workflow.inputs")
      return { data: { inputCount: 1000 } };
    if (command.messageType === "workflow.graph")
      files["graph.json"] = JSON.stringify(
        (command.data as { graph: YpWorkflowGraph }).graph,
      );
    sent.push({
      messageType: command.messageType,
      data: command.data as Record<string, unknown>,
    });
    return { ok: true };
  };
  const asset: YpWorkflowAsset = {
    id: randomUUID(),
    name: "jobs.json",
    bytes: 100,
    version: 1,
    checksum: "a".repeat(64),
    contentType: "application/json",
    source: "upload",
    createdAt: new Date().toISOString(),
  };
  await store.transact(1, (tx) => tx.put("asset", asset.id, asset));
  const actor = { userId: 10, admin: false };
  const finishTrial = async () => {
    const trial = await service.draftRun(1, actor, "trial", [asset.id]);
    // Provider completion is exercised by the container test; use its settled outcome here.
    trial.status = "completed";
    trial.spentMicros = 50_000;
    trial.nodeCosts = {
      analyze: { spentMicros: 50_000, reservedMicros: 0, requests: 5 },
    };
    await store.transact(1, (tx) => tx.put("run", trial.id, trial));
    return trial;
  };
  return { store, service, files, sent, asset, actor, finishTrial };
}

test("bulk approval requires a matching completed trial and an explicit cap; concurrent starts dispatch once", async () => {
  const f = await approvalFixture();
  await assert.rejects(
    f.service.draftRun(1, f.actor, "bulk", [f.asset.id]),
    /Run a successful trial/,
  );
  const trial = await f.finishTrial();
  const bulk = await f.service.draftRun(1, f.actor, "bulk", [f.asset.id]);
  assert.equal(bulk.estimate?.trialRunId, trial.id);
  assert.equal(bulk.estimate?.expectedMicros, 10_000_000);
  await assert.rejects(f.service.startRun(1, f.actor, bulk.id));
  assert.equal(f.sent.length, 0);
  const starts = await Promise.allSettled([
    f.service.startRun(1, f.actor, bulk.id, 20_000_000),
    f.service.startRun(1, f.actor, bulk.id, 20_000_000),
  ]);
  assert.equal(starts.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    f.sent.filter((command) => command.messageType === "workflow.run").length,
    1,
  );
  const approved = (await f.store.transact(1, (tx) =>
    tx.get<YpWorkflowRun>("run", bulk.id),
  ))!;
  assert.equal(approved.budgetMicros, 20_000_000);
  assert.ok(approved.approvedAt);
});

test("interrupted initial preparation resumes from the frozen inputs and package only on request", async () => {
  const { service, actor, asset, store, files, sent } = await approvalFixture();
  const dispatch = service.broker.dispatchCommand;
  const deadlines: number[] = [];
  let previewImage: unknown;
  service.broker.dispatchCommand = async (command) => {
    if (command.messageType === "workflow.inputs")
      previewImage = (command.data as { runtimeImage?: string }).runtimeImage;
    if (["workflow.run", "workflow.control"].includes(command.messageType))
      deadlines.push(command.timeoutMs!);
    return dispatch(command);
  };
  const trial = await service.draftRun(1, actor, "trial", [asset.id]);
  assert.equal(previewImage, trial.runtimeImage);
  await service.startRun(1, actor, trial.id);
  const read = () => store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", trial.id));
  const interruption = {
    executionId: randomUUID(), preparationInterrupted: true, pauseUnconfirmed: false,
  };
  await service.runnerEvent(1, hostId, trial.id, "run.recovered", interruption, "prep");
  assert.partialDeepStrictEqual(await read(), { status: "paused", pauseUnconfirmed: false });
  assert.equal(sent.length, 1);
  assert.equal(await store.transact(1, async (tx) => tx.state.activeRunId), trial.id);
  files["AGENTS.md"] = "Edited after approval";
  await service.controlRun(1, actor, trial.id, "resume");
  assert.equal(sent[1].messageType, "workflow.run");
  assert.deepEqual(sent[1].data.files, sent[0].data.files);
  assert.deepEqual(sent[1].data.assets, [asset]);
  assert.partialDeepStrictEqual(sent[1].data.run, {
    id: trial.id, sourceHash: trial.sourceHash, budgetMicros: trial.budgetMicros,
  });
  const current = { executionId: randomUUID() };
  await service.runnerEvent(1, hostId, trial.id, "run.started", current, "launch");
  await service.runnerEvent(1, hostId, trial.id, "run.recovered", interruption, "stale-prep");
  assert.equal((await read())?.status, "running");
  await service.runnerEvent(1, hostId, trial.id, "run.failed", current, "exit");
  await service.controlRun(1, actor, trial.id, "resume");
  assert.equal(sent[2].messageType, "workflow.control");
  assert.ok(deadlines[0] > 300_000);
  assert.equal(deadlines[1], deadlines[0], "Preparation has the same deadline on initial start and rebuild");
  assert.equal(deadlines[2], 120_000, "Checkpoint resume stays a normal control command");
});

async function interruptedPreparationFixture() {
  const { service, actor, asset, store, sent } = await approvalFixture();
  const trial = await service.draftRun(1, actor, "trial", [asset.id]);
  await service.startRun(1, actor, trial.id);
  await service.runnerEvent(1, hostId, trial.id, "run.recovered", {
    executionId: randomUUID(), preparationInterrupted: true, pauseUnconfirmed: false,
  }, "prep");
  const read = () => store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", trial.id));
  return { service, actor, trial, read, sent };
}

function preparationBroker(service: WorkflowService) {
  const broker = new VmBrokerRegistry();
  const launch = Promise.withResolvers<string>();
  const control = Promise.withResolvers<string>();
  const connectionId = randomUUID();
  broker.bindConnection({
    vmHostId: hostId, connectionId,
    socket: {
      readyState: 1,
      send: (message: string) => {
        const { messageType, commandId, data } = JSON.parse(message);
        if (messageType === "workflow.run" || data.operation === "resume")
          launch.resolve(commandId);
        else control.resolve(commandId);
      },
    } as unknown as WebSocket,
  });
  const dispatch = service.broker.dispatchCommand;
  service.broker.dispatchCommand = (command) =>
    ["workflow.run", "workflow.control"].includes(command.messageType)
      ? broker.dispatchCommand(command)
      : dispatch(command);
  return { broker, connectionId, launch: launch.promise, control: control.promise };
}

test("a rebuilt run can start after a five-minute input transfer and additional snapshot downloads", async (t) => {
  const { service, actor, trial, read } = await interruptedPreparationFixture();
  const { broker, connectionId, launch } = preparationBroker(service);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const resumed = service.controlRun(1, actor, trial.id, "resume");
  const commandId = await launch;
  t.mock.timers.tick(360_000);
  const pending = broker.snapshot(hostId)?.pendingCommandCount;
  const decision = await service.runnerEvent(
    1, hostId, trial.id, "run.started", { executionId: randomUUID() }, "start",
  );
  broker.handleCommandFrame(connectionId, {
    commandId, messageType: "workflow.run.done", data: { accepted: decision?.launch },
  });
  await resumed;
  assert.equal(pending, 1);
  assert.equal(decision?.launch, true);
  const run = await read();
  assert.equal(run?.status, "running");
  assert.equal(run?.preparationInterrupted, undefined);
});

for (const [phase, operation] of [
  ["initial preparation", "pause"],
  ["initial preparation", "cancel"],
  ["rebuild", "pause"],
  ["rebuild", "cancel"],
  ["queued rebuild", "pause"],
  ["queued rebuild", "cancel"],
  ["checkpoint resume", "pause"],
  ["checkpoint resume", "cancel"],
] as const) {
  test(`a queued ${operation} retains its acknowledgement window after a slow ${phase}`, async (t) => {
    const { service, actor, asset, store } = await approvalFixture();
    const trial = await service.draftRun(1, actor, "trial", [asset.id]);
    const checkpoint = phase === "checkpoint resume";
    if (phase !== "initial preparation") {
      await service.startRun(1, actor, trial.id);
      if (checkpoint) {
        await service.runnerEvent(1, hostId, trial.id, "run.started", { executionId: randomUUID() }, "first");
        await service.controlRun(1, actor, trial.id, "pause");
      } else if (phase === "queued rebuild") {
        // The fixture acknowledges the request without confirming a stop.
        await service.controlRun(1, actor, trial.id, "pause");
      } else {
        await service.runnerEvent(1, hostId, trial.id, "run.recovered", {
          executionId: randomUUID(), preparationInterrupted: true, pauseUnconfirmed: false,
        }, "interrupted");
      }
    }
    const { broker, connectionId, launch, control } = preparationBroker(service);
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
    const starting = phase === "initial preparation"
      ? service.startRun(1, actor, trial.id)
      : assert.rejects(service.controlRun(1, actor, trial.id, "resume"), { code: "resume_declined" });
    const launchId = await launch;
    const stopping = service.controlRun(1, actor, trial.id, operation);
    const stopId = await control;
    const launchMs = checkpoint ? workflowCommandTimeoutMs :
      phase === "queued rebuild" ? 2 * workflowPreparationTimeoutMs : workflowPreparationTimeoutMs;
    t.mock.timers.tick(launchMs - 1_000);
    assert.equal(broker.snapshot(hostId)?.pendingCommandCount, 2);
    await assert.rejects(service.controlRun(1, actor, trial.id, operation), /already in progress/);
    const decision = await service.runnerEvent(
      1, hostId, trial.id, "run.started", { executionId: randomUUID() }, "late-launch",
    );
    assert.equal(decision?.launch, false);
    broker.handleCommandFrame(connectionId, {
      commandId: launchId,
      messageType: checkpoint ? "workflow.control.done" : "workflow.run.done",
      data: { accepted: false },
    });
    await starting;
    t.mock.timers.tick(workflowCommandTimeoutMs);
    assert.equal(broker.snapshot(hostId)?.pendingCommandCount, 1);
    broker.handleCommandFrame(connectionId, {
      commandId: stopId, messageType: "workflow.control.done",
      data: {
        runId: trial.id, operation,
        ...(operation === "pause" ? { pauseConfirmed: true } : { cancelConfirmed: true }),
      },
    });
    await stopping;
    await store.transact(1, async (tx) => {
      const run = await tx.get<YpWorkflowRun>("run", trial.id);
      assert.equal(run?.status, operation === "pause" ? "paused" : "cancelled");
      if (operation === "pause") assert.equal(run?.pauseUnconfirmed, false);
      assert.equal(tx.state.activeRunId, operation === "pause" ? trial.id : null);
      assert.equal(await tx.get("run-control", trial.id), undefined);
    });
  });
}

test("an unconfirmed queued pause cannot start a concurrent rebuild on a legacy VM", async () => {
  const { service, actor, store, asset, sent } = await approvalFixture();
  const trial = await service.draftRun(1, actor, "trial", [asset.id]);
  await service.startRun(1, actor, trial.id);
  const read = () => store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", trial.id));
  const dispatch = service.broker.dispatchCommand;
  service.broker.supportsSerializedPreparations = () => false;
  let confirmed = false;
  service.broker.dispatchCommand = async (command) => {
    if (command.messageType !== "workflow.control") return dispatch(command);
    return { data: { runId: trial.id, operation: "pause", ...(confirmed ? { pauseConfirmed: true } : {}) } };
  };
  await service.controlRun(1, actor, trial.id, "pause");
  const paused = await read();
  assert.partialDeepStrictEqual(paused, { pauseUnconfirmed: true, preparationInterrupted: true });
  await assert.rejects(service.controlRun(1, actor, trial.id, "resume"), { code: "preparation_stop_unconfirmed" });
  assert.deepEqual(await read(), paused);
  await service.runnerEvent(1, hostId, trial.id, "run.recovered", {
    executionId: randomUUID(), preparationId: paused!.preparationId!,
    preparationInterrupted: true, pauseUnconfirmed: true,
  }, "unconfirmed-recovery");
  await assert.rejects(service.controlRun(1, actor, trial.id, "resume"), { code: "preparation_stop_unconfirmed" });
  assert.equal(sent.filter((command) => command.messageType === "workflow.run").length, 1);
  confirmed = true;
  await service.controlRun(1, actor, trial.id, "pause");
  await service.controlRun(1, actor, trial.id, "resume");
  assert.equal(sent.filter((command) => command.messageType === "workflow.run").length, 2);
});

test("a serialized rebuild gets a full preparation window after waiting in the queue", async (t) => {
  const { service, actor, asset, sent, store } = await approvalFixture();
  const trial = await service.draftRun(1, actor, "trial", [asset.id]);
  await service.startRun(1, actor, trial.id);
  const dispatch = service.broker.dispatchCommand;
  service.broker.supportsSerializedPreparations = () => true;
  service.broker.dispatchCommand = async () => { throw new Error("lost pause reply"); };
  await assert.rejects(service.controlRun(1, actor, trial.id, "pause"), /lost pause reply/);
  service.broker.dispatchCommand = dispatch;
  const { broker, connectionId, launch } = preparationBroker(service);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
  const resumed = service.controlRun(1, actor, trial.id, "resume");
  const commandId = await launch;
  const first = sent[0].data.run as YpWorkflowRun;
  const replacement = await store.transact(1, async (tx) => {
    const control = await tx.get<{ timeoutMs: number }>("run-control", trial.id);
    assert.equal(control?.timeoutMs, 2 * workflowPreparationTimeoutMs);
    return (await tx.get<YpWorkflowRun>("run", trial.id))!;
  });
  assert.ok(replacement.preparationId);
  assert.notEqual(first.preparationId, replacement.preparationId);
  t.mock.timers.tick(workflowPreparationTimeoutMs - 1);
  const late = await service.runnerEvent(1, hostId, trial.id, "run.started", {
    executionId: randomUUID(), preparationId: first.preparationId!,
  }, "stale-preparation");
  assert.deepEqual(late, { launch: false });
  t.mock.timers.tick(workflowPreparationTimeoutMs - 1);
  await service.recoverRunControl(1);
  assert.equal(broker.snapshot(hostId)?.pendingCommandCount, 1);
  const decision = await service.runnerEvent(1, hostId, trial.id, "run.started", {
    executionId: randomUUID(), preparationId: replacement.preparationId,
  }, "rebuild-start");
  broker.handleCommandFrame(connectionId, {
    commandId, messageType: "workflow.run.done", data: { accepted: decision?.launch },
  });
  await resumed;
  assert.equal(decision?.launch, true);
  assert.equal(await store.transact(1, (tx) => tx.get("run-control", trial.id)), undefined);
});

test("late preparation after a timeout leaves a reusable checkpoint and cannot restart spending", async () => {
  const { service, actor, trial, read, sent } = await interruptedPreparationFixture();
  const dispatch = service.broker.dispatchCommand;
  service.broker.dispatchCommand = async () => { throw new Error("VM broker command timed out"); };
  await assert.rejects(service.controlRun(1, actor, trial.id, "resume"), /timed out/);
  assert.equal((await read())?.preparationInterrupted, true);
  const decision = await service.runnerEvent(
    1, hostId, trial.id, "run.started", { executionId: randomUUID() }, "late-start",
  );
  assert.deepEqual(decision, { launch: false });
  const paused = await read();
  assert.equal(paused?.status, "paused");
  assert.equal(paused?.pauseUnconfirmed, true);
  assert.equal(paused?.preparationInterrupted, undefined);
  service.broker.dispatchCommand = dispatch;
  await service.controlRun(1, actor, trial.id, "resume");
  assert.equal(sent.at(-1)?.messageType, "workflow.control");
});

test("pause and cancel remain available while a rebuild is pending and take precedence over its late reply", async () => {
  for (const operation of ["pause", "cancel"] as const) {
    const { service, actor, trial, read } = await interruptedPreparationFixture();
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    service.broker.dispatchCommand = async (command) => {
      if (command.messageType === "workflow.run") {
        started.resolve();
        await finish.promise;
        return { data: { accepted: false } };
      }
      assert.equal(command.messageType, "workflow.control");
      assert.equal(command.timeoutMs, workflowPreparationTimeoutMs + workflowCommandTimeoutMs);
      // A legacy host cannot confirm the stop until the container exits.
      return { data: { runId: trial.id, operation } };
    };
    const rebuilding = service.controlRun(1, actor, trial.id, "resume");
    await started.promise;
    await assert.rejects(service.controlRun(1, actor, trial.id, "resume"), /already in progress/);
    await service.controlRun(1, actor, trial.id, operation);
    finish.resolve();
    await assert.rejects(rebuilding, { code: "resume_declined" });
    const saved = await read();
    assert.equal(saved?.status, operation === "pause" ? "paused" : "cancelled");
    if (operation === "pause") assert.equal(saved?.pauseUnconfirmed, true);
  }
});

test("a late VM launch is declined after a queued pause or cancellation", async () => {
  for (const operation of ["pause", "cancel"] as const) {
    const { service, actor, asset, store } = await approvalFixture();
    const trial = await service.draftRun(1, actor, "trial", [asset.id]);
    await service.startRun(1, actor, trial.id);
    await service.controlRun(1, actor, trial.id, operation);
    const decision = await service.runnerEvent(
      1, hostId, trial.id, "run.started", { executionId: "late" }, "late-start",
    );
    assert.deepEqual(decision, { launch: false });
    const saved = (await store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", trial.id)))!;
    assert.equal(saved.status, operation === "pause" ? "paused" : "cancelled");
    assert.equal(saved.executionId, undefined);
    assert.ok(!(await store.events(1, 0)).some((e) => e.type === "run.started"));
    if (operation === "pause") {
      assert.equal(saved.preparationInterrupted, undefined, "The late start proved the checkpoint exists");
      await service.controlRun(1, actor, trial.id, "resume");
      const resumed = await service.runnerEvent(
        1, hostId, trial.id, "run.started", { executionId: "resumed" }, "new-start",
      );
      assert.deepEqual(resumed, { launch: true });
    } else {
      assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, trial.id);
      await service.runnerEvent(1, hostId, trial.id, "run.failed", {
        executionId: "late", pauseUnconfirmed: false,
      }, "late-exit");
      assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, null);
    }
  }
});

test("a discounted reused trial cannot understate a fresh bulk estimate", async () => {
  const f = await approvalFixture();
  const trial = await f.finishTrial();
  trial.reuse = {
    runId: randomUUID(),
    fromNodeId: "analyze",
    nodeIds: ["normalize"],
    historicalMicros: 1_000_000,
  };
  await f.store.transact(1, (tx) => tx.put("run", trial.id, trial));
  await assert.rejects(
    f.service.draftRun(1, f.actor, "bulk", [f.asset.id]),
    /successful trial/,
  );
});

test("bulk reuse needs a fresh matching trial, estimates remaining stages, and waits for new approval", async () => {
  const f = await approvalFixture();
  const graph = JSON.parse(f.files["graph.json"]) as YpWorkflowGraph;
  graph.nodes.push({
    ...graph.nodes[0],
    id: "research",
    label: "Research",
    configuration: { depth: 1 },
  });
  graph.edges.push({
    id: "research-edge",
    source: "analyze",
    target: "research",
  });
  f.files["graph.json"] = JSON.stringify(graph);
  await f.finishTrial();
  const original = await f.service.draftRun(1, f.actor, "bulk", [f.asset.id]);
  original.status = "completed";
  original.nodeStates.analyze = {
    status: "completed",
    processed: 1000,
    total: 1000,
  };
  const asset = {
    id: randomUUID(),
    checksum: "saved-output",
    stagePart: { runId: original.id, nodeId: "analyze", part: 0, parts: 1 },
  } as YpWorkflowAsset;
  original.stageOutputs = {
    analyze: {
      assets: [asset],
      checksum: "output",
      originRunId: original.id,
      sourceHash: original.sourceHash,
      fingerprint: original.nodeFingerprints!.analyze,
      spentMicros: 10_000_000,
    },
  };
  await f.store.transact(1, async (tx) => {
    await tx.put("asset", asset.id, asset);
    await tx.put("run", original.id, original);
  });
  graph.nodes.find((n) => n.id === "research")!.configuration.depth = 2;
  f.files["graph.json"] = JSON.stringify(graph);
  const reuse = { runId: original.id, fromNodeId: "research" };
  await assert.rejects(
    f.service.draftRun(1, f.actor, "bulk", [f.asset.id], 5, undefined, reuse),
    /successful trial/,
  );
  const trial = await f.finishTrial();
  trial.nodeCosts!.research = {
    spentMicros: 20_000,
    reservedMicros: 0,
    requests: 5,
  };
  trial.spentMicros += 20_000;
  await f.store.transact(1, (tx) => tx.put("run", trial.id, trial));
  const rerun = await f.service.draftRun(
    1,
    f.actor,
    "bulk",
    [f.asset.id],
    5,
    undefined,
    reuse,
  );
  assert.equal(rerun.status, "awaiting_approval");
  assert.equal(rerun.approvedAt, undefined);
  assert.equal(rerun.budgetMicros, 0);
  assert.equal(rerun.estimate!.expectedMicros, 4_000_000);
  assert.deepEqual(
    rerun.estimate!.agents!.map((a) => a.nodeId),
    ["research"],
  );
  assert.equal(rerun.estimate!.trialRunId, trial.id);
  assert.equal(rerun.reuse!.historicalMicros, 10_000_000);
  await assert.rejects(f.service.startRun(1, f.actor, rerun.id));
  await f.service.startRun(1, f.actor, rerun.id, 5_000_000);
  const dispatched = f.sent.find(
    (command) => command.messageType === "workflow.run",
  )!;
  assert.ok(dispatched);
  assert.deepEqual((dispatched.data.run as YpWorkflowRun).reuse!.nodeIds, [
    "analyze",
  ]);
});

test("source, model prices, reasoning effort and concurrency changes invalidate prior trial approvals", async (t) => {
  for (const change of ["source", "prices", "effort", "concurrency"] as const) {
    await t.test(change, async () => {
      const f = await approvalFixture();
      await f.finishTrial();
      const bulk = await f.service.draftRun(1, f.actor, "bulk", [f.asset.id]);
      if (change === "source")
        f.files["source/analysis.ts"] += "\n// New prompt revision";
      else if (change === "prices")
        f.service.models.definitions[0].priceVersion = "changed";
      else if (change === "effort") {
        const graph = JSON.parse(f.files["graph.json"]) as YpWorkflowGraph;
        graph.nodes.find((node) => node.id === "analyze")!.reasoningEffort =
          "high";
        f.files["graph.json"] = JSON.stringify(graph);
      } else
        await f.store.transact(1, async (tx) => {
          tx.state.config.concurrency = 4;
          tx.state.revision++;
        });
      await assert.rejects(
        f.service.draftRun(1, f.actor, "bulk", [f.asset.id]),
        /Run a successful trial/,
      );
      await assert.rejects(
        f.service.startRun(1, f.actor, bulk.id, 20_000_000),
        /changed/,
      );
      assert.equal(f.sent.length, 0);
      assert.equal(
        await f.store.transact(1, async (tx) => tx.state.spentMicros),
        0,
      );
    });
  }
});

test("model changes apply to future runs while prior selections, default reasoning and prices stay frozen", async () => {
  const f = await approvalFixture();
  const primary = f.service.models.definitions[0];
  primary.reasoning = true;
  primary.reasoningEffort = "max";
  f.service.models.definitions.push({
    ...primary,
    id: "alternative-model",
    label: "Alternative",
    reasoningEffort: "high",
  });
  const first = await f.finishTrial();
  const savedModel = structuredClone(first.modelCatalog![0]);
  assert.equal(savedModel.reasoningEffort, "max");

  primary.reasoningEffort = "low";
  primary.priceVersion = "updated";
  const state = await f.store.transact(1, async (tx) => tx.state);
  const graph = structuredClone(state.graph);
  graph.nodes[0].models = {
    default: "alternative-model",
    review: "test-model",
  };
  graph.nodes[0].reasoningEffort = "high";
  await f.service.updateGraph(1, f.actor, graph, state.revision);
  await assert.rejects(
    f.service.updateGraph(1, f.actor, graph, state.revision),
    /Graph changed/,
  );
  await assert.rejects(
    f.service.draftRun(1, f.actor, "bulk", [f.asset.id]),
    /Run a successful trial/,
  );
  const next = await f.service.draftRun(1, f.actor, "trial", [f.asset.id]);
  assert.deepEqual(next.graph.nodes[0].models, {
    default: "alternative-model",
    review: "test-model",
  });
  assert.equal(next.graph.nodes[0].reasoningEffort, "high");

  const snapshot = await f.service.snapshot(1, f.actor);
  const old = snapshot.runs.find((run) => run.id === first.id)!;
  assert.deepEqual(old.graph.nodes[0].models, { default: "test-model" });
  assert.equal(old.graph.nodes[0].reasoningEffort, undefined);
  assert.deepEqual(old.modelCatalog, [savedModel]);
  assert.equal(snapshot.workspace.config.codexModel, state.config.codexModel);
  assert.equal(
    snapshot.models.find((model) => model.id === "test-model")!.reasoningEffort,
    "low",
  );

  // Runs created before the UI metadata field still have an immutable catalog in storage.
  delete first.modelCatalog;
  await f.store.transact(1, (tx) => tx.put("run", first.id, first));
  assert.deepEqual(
    (await f.service.snapshot(1, f.actor)).runs.find(
      (run) => run.id === first.id,
    )!.modelCatalog,
    [savedModel],
  );
});
test("changing OpenAI service tiers requires a fresh trial and freezes each run's priced variant", async () => {
  const f = await approvalFixture();
  f.service.models.definitions.push(...builtinProcessingModels("all"));
  const selectTier = async (id: string) => {
    const state = await f.store.transact(1, async (tx) => tx.state);
    const graph = structuredClone(state.graph);
    graph.nodes[0].models.default = id;
    await f.service.updateGraph(1, f.actor, graph, state.revision);
  };
  await selectTier("gpt-6-luna-flex");
  const flexTrial = await f.finishTrial();
  const approvedFlex = await f.service.draftRun(1, f.actor, "bulk", [
    f.asset.id,
  ]);
  const savedFlex = structuredClone(flexTrial.modelCatalog![0]);
  assert.equal(savedFlex.id, "gpt-6-luna-flex");
  assert.equal(savedFlex.apiModel, "gpt-6-luna");
  assert.equal(savedFlex.inferenceType, "flex");
  assert.equal(savedFlex.outputMicrosPerMillion, 250_000);

  await selectTier("gpt-6-luna-priority");
  await assert.rejects(
    f.service.draftRun(1, f.actor, "bulk", [f.asset.id]),
    /successful trial/,
  );
  await assert.rejects(
    f.service.startRun(1, f.actor, approvedFlex.id, 20_000_000),
    /changed/,
  );
  const priorityTrial = await f.finishTrial();
  assert.equal(priorityTrial.modelCatalog![0].id, "gpt-6-luna-priority");
  assert.equal(priorityTrial.modelCatalog![0].apiModel, "gpt-6-luna");
  assert.equal(priorityTrial.modelCatalog![0].inferenceType, "priority");
  assert.equal(
    priorityTrial.modelCatalog![0].outputMicrosPerMillion,
    1_000_000,
  );
  assert.notEqual(priorityTrial.fingerprint, flexTrial.fingerprint);
  const bulk = await f.service.draftRun(1, f.actor, "bulk", [f.asset.id]);
  assert.equal(bulk.estimate?.trialRunId, priorityTrial.id);

  const snapshot = await f.service.snapshot(1, f.actor);
  assert.deepEqual(
    snapshot.runs.find((run) => run.id === flexTrial.id)!.modelCatalog,
    [savedFlex],
  );
  assert.equal(
    snapshot.runs.find((run) => run.id === flexTrial.id)!.graph.nodes[0].models
      .default,
    savedFlex.id,
  );
});

test("new input versions require a fresh trial while existing approvals retain the original inputs", async () => {
  const f = await approvalFixture();
  await f.finishTrial();
  const bulk = await f.service.draftRun(1, f.actor, "bulk", [f.asset.id]);
  const updated = {
    ...f.asset,
    id: randomUUID(),
    version: 2,
    checksum: "b".repeat(64),
  };
  await f.store.transact(1, (tx) => tx.put("asset", updated.id, updated));
  await assert.rejects(
    f.service.draftRun(1, f.actor, "bulk", [updated.id]),
    /Run a successful trial/,
  );
  await f.service.startRun(1, f.actor, bulk.id, 20_000_000);
  const dispatched = f.sent.find(
    (command) => command.messageType === "workflow.run",
  )!;
  assert.deepEqual(dispatched.data.assets, [f.asset]);
});
test("chat uses the active thread and the group administrator's selected Codex model", async () => {
  let sent: Record<string, unknown> | undefined;
  const { store, service } = await setup(async (command) => {
    sent = command.data;
    VmSessionTurnStartPayloadSchema.parse(sent);
    return {};
  });
  await store.transact(1, async (tx) => {
    tx.state.sessionId = runId;
    await tx.put("session", runId, {
      id: runId,
      ownerId: 10,
      status: "ready",
      active: false,
      threadId: "thread-1",
    });
  });
  await service.chat(
    1,
    { userId: 10, admin: false },
    "Review the inputs",
    false,
  );
  assert.equal(sent?.codexThreadId, "thread-1");
  assert.deepEqual(sent?.overrides, {
    model: "test-codex",
    reasoningEffort: "max",
    serviceTier: "regular",
  });
});
test("Codex session keeps its primary retry active across foreign status and stale completions", async () => {
  const { store, service } = await setup();
  const workspaceId = await store.transact(1, async (tx) => {
    tx.state.sessionId = runId;
    await tx.put("session", runId, {
      id: runId, ownerId: 10, status: "ready", active: false, threadId: "primary",
    });
    return tx.state.id;
  });
  service.workspaceGroups.set(workspaceId, 1);
  const base = { sessionId: runId, workspaceId, vmHostId: hostId, payload: {} };
  const turn = { ...base, codexThreadId: "primary", codexTurnId: "retry" };
  await service.ingestSession(hostId, { ...turn, seq: 1, eventType: "turn.started" });
  await service.ingestSession(hostId, {
    ...base, seq: 2, codexThreadId: "unrelated", eventType: "thread.status.changed",
  });
  const session = () => store.transact(1, (tx) =>
    tx.get<{ threadId: string; active: boolean }>("session", runId),
  );
  assert.equal((await session())?.threadId, "primary");
  await service.ingestSession(hostId, {
    ...turn, seq: 3, codexTurnId: "old", eventType: "turn.completed",
  });
  await service.ingestSession(hostId, {
    ...turn, seq: 4, codexThreadId: "unrelated", eventType: "turn.completed",
  });
  assert.equal((await session())?.active, true);
  await service.ingestSession(hostId, {
    ...turn, seq: 5, codexThreadId: "unrelated", codexTurnId: "foreign", eventType: "turn.started",
  });
  await service.ingestSession(hostId, { ...turn, seq: 6, eventType: "turn.completed" });
  assert.equal((await session())?.active, false);
  assert.deepEqual(
    (await store.events(1, 0))
      .filter((event) => event.type === "session.event" && String(event.data.eventType).startsWith("turn."))
      .map((event) => [event.data.eventType, event.data.turnId]),
    [["turn.started", "retry"], ["turn.completed", "retry"]],
  );
});

async function retryingChat({
  interruptedRetry = true, delayed = false, activeTurnId = null,
}: { interruptedRetry?: boolean; delayed?: boolean; activeTurnId?: string | null } = {}) {
  const commands: { messageType: string; data: Record<string, unknown> }[] = [];
  const vmEventStreamId = "retry-stream";
  const { store, service } = await setup(async (command) => {
    commands.push(command);
    if (command.messageType === "session.interrupt")
      return {
        data: {
          codexTurnId: activeTurnId,
          result: { interruptedRetry, interruptedTurnId: "original", vmEventStreamId, vmEventSeqBoundary: 2 },
        },
      };
    return {};
  });
  const actor = { userId: 10, admin: false };
  const workspaceId = await store.transact(1, async (tx) => {
    tx.state.sessionId = runId;
    await tx.put("session", runId, {
      id: runId, ownerId: 10, status: "ready", active: true, threadId: "primary", turnId: "original",
    });
    return tx.state.id;
  });
  service.workspaceGroups.set(workspaceId, 1);
  const base = { sessionId: runId, workspaceId, vmHostId: hostId, codexThreadId: "primary", vmEventStreamId };
  if (!delayed) await service.ingestSession(hostId, {
    ...base, seq: 1, eventType: "thread.closed", payload: { willRetry: true },
  });
  return { store, service, base, actor, commands };
}

test("Codex session stays ready while a closed primary thread is being retried", async () => {
  const { store, service, base, actor, commands } = await retryingChat();
  const snapshot = await service.snapshot(1, actor);
  assert.equal(snapshot.assistantSession?.active, true);
  assert.equal(snapshot.assistantSession?.turnId, undefined);
  await assert.rejects(service.chat(1, actor, "Too early", false), /retry|recover/i);
  await assert.rejects(service.chat(1, actor, "Also too early", true, "original"), /retry|recover/i);
  assert.equal(commands.length, 0);
  assert.ok(!(await store.events(1, 0)).some((event) =>
    event.type === "chat.user" || event.type === "session.turn.uncertain",
  ));
  await service.ingestSession(hostId, {
    ...base, seq: 2, eventType: "turn.started", codexTurnId: "replacement", payload: {},
  });
  const current = await service.ensureSession(1, actor);
  assert.equal(current.id, runId);
  assert.equal(current.active, true);
  assert.equal(current.turnId, "replacement");
  await service.chat(1, actor, "Follow up", true, "replacement");
  assert.equal(commands.at(-1)?.messageType, "session.turn.steer");
  await service.ingestSession(hostId, { ...base, seq: 3, eventType: "thread.closed", payload: {} });
  const closed = await store.transact(1, (tx) => tx.get<{ status: string }>("session", runId));
  assert.equal(closed?.status, "closed");
});

for (const eventType of ["thread.closed", "turn.completed"] as const) {
  test(`Codex session cancellation precedes delayed ${eventType} delivery`, async () => {
    const { service, base, actor, store } = await retryingChat({ delayed: true });
    await service.sessionControl(1, actor, "interrupt", {});
    await service.ingestSession(hostId, {
      ...base, seq: 1, eventType, payload: { willRetry: true },
      ...(eventType === "turn.completed" ? { codexTurnId: "original" } : {}),
    });
    assert.equal((await service.ensureSession(1, actor)).active, false);
    assert.ok((await store.events(1, 0)).some((event) => event.data.eventType === eventType));
    await service.chat(1, actor, "New request", false);
    await service.ingestSession(hostId, {
      ...base, seq: 2, eventType: "turn.started", codexTurnId: "new", payload: {},
    });
    assert.equal((await service.snapshot(1, actor)).assistantSession?.turnId, "new");
    await service.ingestSession(hostId, {
      ...base, seq: 3, eventType: "thread.closed", payload: { willRetry: true },
    });
    await assert.rejects(service.chat(1, actor, "Still pending", false), /retry|recover/i);
  });
}

test("Codex session transfers a recovered completion directly to the worker still active", async () => {
  const { service, base, actor } = await retryingChat();
  await service.ingestSession(hostId, {
    ...base, seq: 2, eventType: "turn.completed", codexTurnId: "original",
    payload: {
      recoveredFromHistory: true, turn: { id: "original", status: "completed" },
      activeTurnId: "other-worker",
    },
  });
  const snapshot = await service.snapshot(1, actor);
  assert.equal(snapshot.assistantSession?.turnId, "other-worker");
  await assert.rejects(service.chat(1, actor, "Too early", false), /working/i);
  await assert.rejects(
    service.restoreRevision(1, actor, "a".repeat(64), snapshot.workspace.revision),
    /stop the Codex turn/,
  );
  await service.ingestSession(hostId, {
    ...base, seq: 3, eventType: "turn.completed", codexTurnId: "other-worker", payload: {},
  });
  assert.equal((await service.ensureSession(1, actor)).active, false);
});

test("Codex session ignores a cancelled attempt ending between the next request and its start", async () => {
  const { service, base, actor, store } = await retryingChat();
  await service.sessionControl(1, actor, "interrupt", {});
  await service.chat(1, actor, "Next request", false);
  await service.ingestSession(hostId, {
    ...base, seq: 2, eventType: "turn.completed", codexTurnId: "original",
    payload: { turn: { id: "original", status: "interrupted" } },
  });
  assert.ok(!(await store.events(1, 0)).some((event) => event.data.eventType === "turn.completed"));
  const snapshot = await service.snapshot(1, actor);
  assert.equal(snapshot.assistantSession?.active, true);
  assert.equal(snapshot.assistantSession?.turnId, undefined);
  await assert.rejects(service.chat(1, actor, "Too early", false), /working/i);
  await assert.rejects(
    service.restoreRevision(1, actor, "a".repeat(64), snapshot.workspace.revision),
    /stop the Codex turn/,
  );
  await service.ingestSession(hostId, {
    ...base, seq: 3, eventType: "turn.started", codexTurnId: "new", payload: {},
  });
  await service.ingestSession(hostId, {
    ...base, seq: 4, eventType: "turn.completed", codexTurnId: "new", payload: {},
  });
  assert.equal((await service.ensureSession(1, actor)).active, false);
});

test("Codex session observes the cancelled source's exit when the interrupt still reports it running", async () => {
  const { service, base, actor } = await retryingChat({ activeTurnId: "original" });
  await service.sessionControl(1, actor, "interrupt", {});
  assert.equal((await service.ensureSession(1, actor)).active, true);
  await service.ingestSession(hostId, {
    ...base, seq: 2, eventType: "turn.completed", codexTurnId: "original", payload: {},
  });
  assert.equal((await service.ensureSession(1, actor)).active, false);
});

function pendingChatRetry(turnId?: string) {
  return {
    method: "turn/start", ...(turnId ? { turnId } : {}), params: { threadId: "primary" },
    metadata: {
      owner: "yp-live-workflow", scheduled: true, classification: "server_overloaded",
      attempt: 1, nominalDelayMs: 100, delayMs: 100, nextRetryAt: new Date().toISOString(),
    },
  };
}

for (const workerFirst of [false, true]) {
  test(`Codex session reconciles live retry success with a blocking worker (worker exits first=${workerFirst})`, async () => {
    const { service, actor, base } = await retryingChat();
    await service.ingestSession(hostId, {
      ...base, seq: 2, eventType: "turn.started", codexTurnId: "worker",
      payload: { pendingLogicalTurnRetry: pendingChatRetry("original") },
    });
    const complete = (seq: number, id: string) => service.ingestSession(hostId, {
      ...base, seq, eventType: "turn.completed", codexTurnId: id, payload: { turn: { id, status: "completed" } },
    });
    await complete(3, workerFirst ? "worker" : "original");
    const snapshot = await service.snapshot(1, actor);
    assert.equal(snapshot.assistantSession?.active, true);
    assert.equal(snapshot.assistantSession?.turnId, workerFirst ? undefined : "worker");
    await assert.rejects(service.chat(1, actor, "Too early", false), /working|recover/i);
    await assert.rejects(
      service.restoreRevision(1, actor, "a".repeat(64), snapshot.workspace.revision),
      /stop the Codex turn/,
    );
    await complete(4, workerFirst ? "original" : "worker");
    assert.equal((await service.ensureSession(1, actor)).active, false);
  });
}

test("Codex session transfers a live source completion to a worker known only to the VM", async () => {
  const { service, actor, base } = await retryingChat();
  await service.ingestSession(hostId, {
    ...base, seq: 2, eventType: "turn.completed", codexTurnId: "original",
    payload: { turn: { id: "original", status: "completed" }, activeTurnId: "worker" },
  });
  assert.equal((await service.snapshot(1, actor)).assistantSession?.turnId, "worker");
  await service.ingestSession(hostId, {
    ...base, seq: 3, eventType: "turn.completed", codexTurnId: "worker", payload: {},
  });
  assert.equal((await service.ensureSession(1, actor)).active, false);
});

for (const outcome of ["replacement", "terminal error"] as const) {
  test(`Codex session reserves a turnless retry through unrelated completions until ${outcome}`, async () => {
    const { service, actor, base, store, commands } = await retryingChat({ delayed: true });
    await service.ingestSession(hostId, {
      ...base, seq: 1, eventType: "turn.completed", codexTurnId: "original", payload: {},
    });
    await service.chat(1, actor, "New request", false);
    const pendingLogicalTurnRetry = pendingChatRetry();
    const rawPayload = { method: "yp-live-workflow/logicalTurnRetry/error" };
    await service.ingestSession(hostId, {
      ...base, seq: 2, eventType: "session.error", rawPayload,
      payload: { willRetry: false, ypLiveWorkflowRetry: pendingLogicalTurnRetry.metadata, pendingLogicalTurnRetry },
    });
    await service.ingestSession(hostId, {
      ...base, seq: 3, eventType: "turn.started", codexTurnId: "worker", payload: { pendingLogicalTurnRetry },
    });
    let seq = 3;
    for (const id of ["original", "worker"]) {
      await service.ingestSession(hostId, {
        ...base, seq: ++seq, eventType: "turn.completed", codexTurnId: id, payload: { turn: { id, status: "completed" } },
      });
      const session = await service.ensureSession(1, actor);
      assert.equal(session.active, true);
      assert.equal(session.retryPending, true);
      assert.equal(session.turnId, undefined);
      await assert.rejects(service.chat(1, actor, "Too early", false), /recover/i);
    }
    assert.equal(commands.length, 1);
    if (outcome === "replacement") {
      await service.ingestSession(hostId, {
        ...base, seq: ++seq, eventType: "turn.started", codexTurnId: "replacement",
        payload: { logicalTurnRetryStarted: pendingLogicalTurnRetry, pendingLogicalTurnRetry: null },
      });
      await service.chat(1, actor, "Steer", true, "replacement");
      assert.equal(commands.at(-1)?.data.codexTurnId, "replacement");
    } else {
      await service.ingestSession(hostId, {
        ...base, seq: ++seq, eventType: "session.error", rawPayload, payload: { willRetry: false },
      });
      const ended = await store.transact(1, (tx) => tx.get<{ status: string; active: boolean }>("session", runId));
      assert.equal(ended?.active, false);
      assert.equal(ended?.status, "error");
    }
  });
}

test("Codex session keeps the original retry target while a worker blocks the replacement", async () => {
  const { service, actor, base, commands } = await retryingChat();
  const pendingLogicalTurnRetry = pendingChatRetry("original");
  await service.ingestSession(hostId, {
    ...base, seq: 2, eventType: "turn.started", codexTurnId: "other-worker",
    payload: { pendingLogicalTurnRetry },
  });
  const current = await service.ensureSession(1, actor);
  assert.equal(current.turnId, "original");
  assert.equal(current.retryPending, true);
  assert.equal((await service.snapshot(1, actor)).assistantSession?.turnId, undefined);
  await assert.rejects(service.chat(1, actor, "Steer", true, "other-worker"), /recover/i);
  await service.ingestSession(hostId, {
    ...base, seq: 3, eventType: "turn.completed", codexTurnId: "other-worker", payload: {},
  });
  await assert.rejects(service.chat(1, actor, "Too early", false), /recover/i);
  assert.equal(commands.length, 0);
  await service.ingestSession(hostId, {
    ...base, seq: 4, eventType: "turn.started", codexTurnId: "replacement",
    payload: { pendingLogicalTurnRetry: null, logicalTurnRetryStarted: pendingLogicalTurnRetry },
  });
  await service.chat(1, actor, "Now steer", true, "replacement");
  assert.equal(commands.at(-1)?.data.codexTurnId, "replacement");
});

test("Codex session keeps the surviving worker reserved after cancelling a retry", async () => {
  const { service, base, actor } = await retryingChat({ activeTurnId: "other-worker" });
  await service.sessionControl(1, actor, "interrupt", {});
  const snapshot = await service.snapshot(1, actor);
  assert.equal(snapshot.assistantSession?.turnId, "other-worker");
  await assert.rejects(service.chat(1, actor, "Too early", false), /working/i);
  await assert.rejects(
    service.restoreRevision(1, actor, "a".repeat(64), snapshot.workspace.revision),
    /stop the Codex turn/,
  );
  await service.ingestSession(hostId, {
    ...base, seq: 2, eventType: "turn.completed", codexTurnId: "original", payload: {},
  });
  assert.equal((await service.ensureSession(1, actor)).active, true);
  await service.ingestSession(hostId, {
    ...base, seq: 3, eventType: "turn.completed", codexTurnId: "other-worker", payload: {},
  });
  assert.equal((await service.ensureSession(1, actor)).active, false);
});

test("Codex session keeps its reservation through an unconfirmed interrupt and a retrying completion", async () => {
  const { service, base, actor, store } = await retryingChat({ interruptedRetry: false });
  await service.sessionControl(1, actor, "interrupt", {});
  await assert.rejects(service.chat(1, actor, "Still waiting", false), /retry|recover/i);
  await service.ingestSession(hostId, {
    ...base, seq: 2, eventType: "turn.completed", codexTurnId: "original",
    payload: { turn: { id: "original", status: "interrupted" }, willRetry: true },
  });
  await assert.rejects(service.chat(1, actor, "Still retrying", false), /retry|recover/i);
  await service.ingestSession(hostId, {
    ...base, seq: 3, eventType: "session.error", payload: { willRetry: false },
    rawPayload: { method: "yp-live-workflow/logicalTurnRetry/error" },
  });
  const ended = await store.transact(1, (tx) =>
    tx.get<{ active: boolean; status: string }>("session", runId),
  );
  assert.equal(ended?.active, false);
  assert.equal(ended?.status, "error");
});

for (const outcome of ["history", "interrupt"] as const) {
  test(`Codex session releases a closed thread retry on ${outcome} without a replacement start`, async () => {
    const { service, base, actor, commands } = await retryingChat();
    if (outcome === "history") {
      await service.ingestSession(hostId, {
        ...base, seq: 2, eventType: "turn.completed", codexTurnId: "original",
        payload: { turn: { id: "original", status: "completed" } },
      });
    } else {
      await service.sessionControl(1, actor, "interrupt", {});
      assert.equal(commands.at(-1)?.data.codexTurnId, "original");
    }
    assert.equal((await service.ensureSession(1, actor)).active, false);
    await service.chat(1, actor, "Next message", false);
    assert.equal(commands.at(-1)?.messageType, "session.turn.start");
  });
}

test("live assistant settings apply on the next turn, preserve steering and reuse the thread", async () => {
  const commands: { messageType: string; data: Record<string, unknown> }[] = [];
  const { store, service } = await setup(async (command) => {
    commands.push(command);
    if (command.messageType === "session.turn.start")
      VmSessionTurnStartPayloadSchema.parse(command.data);
    return {};
  });
  const actor = { userId: 10, admin: false };
  const state = await store.transact(1, async (tx) => {
    tx.state.sessionId = runId;
    await tx.put("session", runId, {
      id: runId,
      ownerId: 10,
      status: "ready",
      active: false,
      threadId: "thread-1",
    });
    return tx.state;
  });
  service.workspaceGroups.set(state.id, 1);
  const original = assistantSettings(state.config);
  const selected: YpWorkflowAssistantSettings = {
    model: "gpt-6-sol",
    reasoningEffort: "high",
    serviceTier: "fast",
  };
  const runBefore = await store.transact(1, (tx) => tx.get("run", runId));
  const event = (
    seq: number,
    eventType: "turn.started" | "turn.completed",
    turnId: string,
  ) =>
    service.ingestSession(hostId, {
      seq,
      eventType,
      sessionId: runId,
      workspaceId: state.id,
      vmHostId: hostId,
      codexThreadId: "thread-1",
      codexTurnId: turnId,
      payload: {},
    });
  await service.chat(1, actor, "First message", false);
  await event(1, "turn.started", "turn-one");
  await service.updateAssistantSettings(1, actor, {
    settings: selected,
    expected: original,
  });
  const running = await service.snapshot(1, actor);
  assert.deepEqual(running.assistantSession, {
    active: true,
    turnId: "turn-one",
    turnSettings: original,
  });
  assert.equal(running.workspace.revision, state.revision);
  assert.deepEqual(running.workspace.graph, state.graph);
  assert.deepEqual(
    await store.transact(1, (tx) => tx.get("run", runId)),
    runBefore,
  );
  assert.equal(
    running.workspace.config.budgetMicros,
    state.config.budgetMicros,
  );
  await service.chat(1, actor, "Focus on the first record", true, "turn-one");
  assert.equal(commands.at(-1)!.messageType, "session.turn.steer");
  assert.equal(commands.at(-1)!.data.codexTurnId, "turn-one");
  assert.equal(commands.at(-1)!.data.overrides, undefined);
  await assert.rejects(
    service.chat(1, actor, "Do not overlap turns", false),
    /assistant is working/,
  );
  // Discovery is available to the active operator, including a non-admin.
  await service.codexModels(1, actor);
  assert.equal(commands.at(-1)!.messageType, "workflow.models");
  await event(2, "turn.completed", "turn-one");
  await assert.rejects(
    service.chat(1, actor, "No active turn", true),
    /active assistant turn/,
  );
  await service.chat(1, actor, "Second message", false);
  assert.deepEqual(commands.at(-1)!.data.overrides, selected);
  assert.equal(commands.at(-1)!.data.codexThreadId, "thread-1");
  assert.deepEqual((await service.snapshot(1, actor)).assistantSession, {
    active: true,
    turnSettings: selected,
  });
  await event(3, "turn.started", "turn-two");
  await assert.rejects(
    service.chat(1, actor, "Late steering draft", true, "turn-one"),
    /turn you were steering has ended/,
  );
  await service.ingestSession(hostId, {
    seq: 4,
    eventType: "thread.closed",
    sessionId: runId,
    workspaceId: state.id,
    vmHostId: hostId,
    codexThreadId: "review-thread",
    payload: { detachedReview: true },
  });
  assert.equal((await service.snapshot(1, actor)).assistantSession?.turnId, "turn-two");
  await event(5, "turn.completed", "turn-two");
  const standard: YpWorkflowAssistantSettings = {
    ...selected,
    serviceTier: "regular",
  };
  await service.updateAssistantSettings(1, actor, {
    settings: standard,
    expected: selected,
  });
  await service.chat(1, actor, "Third message", false);
  // Verify the actual app-server request clears a previous Fast override.
  const params = turnStartParams(
    {
      commandId: "test-command",
      sessionId: runId,
      runId: state.id,
      runStepId: "test-step",
      nodeId: "test-node",
      workspaceId: state.id,
      vmHostId: hostId,
      runtimeProfileId: state.id,
      inputPayload: {},
      runtimeSnapshot: { modelDefaults: { ...selected } },
      layout: {
        rootPath: "/tmp/workflow",
        workspacePath: "/tmp/workflow/workspace",
        codexHomePath: "/tmp/workflow/codex-home",
        artifactsPath: "/tmp/workflow/artifacts",
        cachePath: "/tmp/workflow/cache",
      },
    },
    [{ type: "text", text: "Third message" }],
    commands.at(-1)!.data.overrides as Record<string, string>,
  );
  assert.equal(params.model, selected.model);
  assert.equal(params.effort, selected.reasoningEffort);
  assert.equal(params.serviceTier, null);
  assert.ok(
    !commands.some((c) =>
      ["session.start", "session.terminate", "session.interrupt"].includes(
        c.messageType,
      ),
    ),
  );
  const messages = (await store.events(1, 0)).filter(
    (e) => e.type === "chat.user",
  );
  assert.deepEqual(
    messages.map((e) => e.data.assistantSettings),
    [original, original, selected, standard],
  );
  assert.deepEqual(
    messages.map((e) => e.data.steer),
    [false, true, false, false],
  );
});
test("assistant settings reject stale edits, invalid values, and operators without current control", async () => {
  const { store, service } = await setup();
  const actor = { userId: 10, admin: false };
  const expected = assistantSettings(
    (await service.snapshot(1, actor)).workspace.config,
  );
  const settings: YpWorkflowAssistantSettings = {
    ...expected,
    model: "gpt-6-sol",
    reasoningEffort: "high",
    serviceTier: "fast",
  };
  for (const invalid of [
    { ...settings, model: "  " },
    { ...settings, reasoningEffort: "auto" },
    { ...settings, serviceTier: "unlimited" },
    { ...settings, budgetMicros: 500 },
  ])
    await assert.rejects(
      service.updateAssistantSettings(1, actor, {
        settings: invalid,
        expected,
      }),
    );
  for (const unauthorized of [
    { userId: 11, admin: true },
    { userId: 99, admin: false },
  ]) {
    await assert.rejects(
      service.updateAssistantSettings(1, unauthorized, { settings, expected }),
      /operator/,
    );
    await assert.rejects(service.codexModels(1, unauthorized), /operator/);
  }
  await store.transact(1, (tx) =>
    tx.put("lease", "transition", { id: "fixture" }),
  );
  await assert.rejects(
    service.updateAssistantSettings(1, actor, { settings, expected }),
    /transition/,
  );
  await store.transact(1, (tx) => tx.remove("lease", "transition"));
  await service.updateAssistantSettings(1, actor, { settings, expected });
  const current = (await service.snapshot(1, actor)).workspace.config;
  await assert.rejects(
    service.configure(
      1,
      { ...actor, admin: true },
      {
        ...current,
        codexModel: expected.model,
        expectedAssistantSettings: expected,
      },
    ),
    /settings changed/,
  );
  await assert.rejects(
    service.updateAssistantSettings(1, actor, { settings: expected, expected }),
    /settings changed/,
  );
  assert.deepEqual(
    assistantSettings((await service.snapshot(1, actor)).workspace.config),
    settings,
  );
  assert.equal(
    (await store.events(1, 0)).filter(
      (e) => e.type === "assistant.settings.updated",
    ).length,
    1,
  );
});
test("disconnect serializes account replacement and takeover until the old session has stopped", async () => {
  let finish!: () => void, entered!: () => void;
  const starting = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const { store, service } = await setup(async () => {
    entered();
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    return {};
  });
  await store.transact(1, async (tx) => {
    tx.state.sessionId = runId;
    await tx.put("session", runId, {
      id: runId,
      ownerId: 10,
      status: "ready",
      active: true,
    });
    await tx.put("account", "10", {
      id: "account-10",
      hostId,
      sealed: "old-credential",
    });
  });
  const disconnect = service.disconnect(1, { userId: 10, admin: false });
  await starting;
  await assert.rejects(
    service.claim(1, { userId: 11, admin: true }, true),
    /transition/,
  );
  await assert.rejects(
    service.login(1, { userId: 10, admin: false }),
    /pending account operation/,
  );
  finish();
  await disconnect;
  assert.equal(
    await store.transact(1, (tx) => tx.get("account", "10")),
    undefined,
  );
  await service.claim(1, { userId: 11, admin: true }, true);
  assert.equal(
    await store.transact(1, async (tx) => tx.state.operator?.userId),
    11,
  );
});
test("an automatic spending pause after resume needs a new VM stop confirmation", async () => {
  for (const reason of ["cap", "unknown", "disconnect"]) {
    const commands: unknown[] = [];
    const { store, service, run } = await setup(async ({ data }) => {
      commands.push(data.operation);
      return { data: { runId, operation: data.operation, pauseConfirmed: data.operation === "pause" } };
    });
    const actor = { userId: 10, admin: false };
    await store.transact(1, async (tx) => {
      tx.state.activeRunId = runId;
    });
    await service.controlRun(1, actor, runId, "pause");
    await service.controlRun(1, actor, runId, "resume");
    const { budget } = service.models;
    const request = {
      id: randomUUID(), runId, nodeId: "analyze", request: {},
      maximumMicros: 100, description: "Model test",
    };
    if (reason === "cap") {
      await assert.rejects(
        budget.reserve(1, { ...request, maximumMicros: run.budgetMicros + 1 }),
        { code: "budget_exceeded" },
      );
    } else if (reason === "unknown") {
      await budget.reserve(1, request);
      await budget.unknown(1, request.id);
    } else {
      await store.transact(1, async (tx) => {
        await tx.put("connector", "web", {});
        await tx.put("run-connector", `${runId}:web`, {});
      });
      await new ConnectorService(store, service.secrets).revoke(1, "web");
    }
    const paused = (await service.snapshot(1, actor)).runs[0];
    assert.equal(paused.status, "paused");
    assert.equal(paused.pauseUnconfirmed, undefined);
    await service.controlRun(1, actor, runId, "pause");
    const stopped = (await service.snapshot(1, actor)).runs[0];
    assert.equal(stopped.status, "paused");
    assert.equal(stopped.pauseUnconfirmed, false);
    assert.equal(stopped.reservedMicros, paused.reservedMicros);
    assert.equal(stopped.error, paused.error);
    assert.deepEqual(commands, ["pause", "resume", "pause"]);
  }
});
test("a legacy pause reply stays retryable until the late execution confirms cleanup", async () => {
  const { service, store, run } = await setup();
  const actor = { userId: 10, admin: false };
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    await tx.put("run", runId, { ...run, status: "queued" });
  });
  const pause = () => service.controlRun(1, actor, runId, "pause");
  const read = async () => (await service.snapshot(1, actor)).runs[0];
  const legacy = { runId, operation: "pause" };
  for (const data of [
    legacy,
    { ...legacy, pauseConfirmed: false },
    { ...legacy, pauseConfirmed: true, runId: randomUUID() },
    { ...legacy, pauseConfirmed: true, operation: "resume" },
  ]) {
    service.broker.dispatchCommand = async () => ({ ok: true, data });
    await pause();
    assert.partialDeepStrictEqual(await read(), { status: "paused", pauseUnconfirmed: true });
  }
  assert.ok(!(await store.events(1, 0)).some((e) => e.type === "run.pause.confirmed"));
  // An older VM may ignore a declined start and actually run the container.
  const exit = { executionId: "late" };
  assert.deepEqual(await service.runnerEvent(1, hostId, runId, "run.started", exit, "late-start"), {
    launch: false,
  });
  assert.equal((await read()).pauseUnconfirmed, true);
  await service.runnerEvent(1, hostId, runId, "run.failed", exit, "late-exit");
  assert.partialDeepStrictEqual(await read(), { pauseUnconfirmed: true, pendingResumeExecutionId: "late" });
  await service.runnerEvent(1, hostId, runId, "run.recovered", {
    ...exit, pauseUnconfirmed: false,
  }, "late-cleanup");
  assert.partialDeepStrictEqual(await read(), { status: "paused", pauseUnconfirmed: false });
});
async function interruptedResumeFixture(mode: "resume" | "prepare" | "legacy" = "resume") {
  const { store, service, run } = await setup();
  const actor = { userId: 10, admin: false };
  const preparationId = randomUUID();
  const timeoutMs = mode === "legacy" ? 300_000 :
    mode === "prepare" ? 2 * workflowPreparationTimeoutMs : workflowCommandTimeoutMs;
  // Persist the state just after the API committed resume, before dispatch.
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    await tx.put("run", runId, {
      ...run, status: "running", executionId: "previous",
      ...(mode === "legacy" ? {} : { preparationId, pendingResumeExecutionId: null }),
    });
    await tx.put("run-control", runId, {
      id: preparationId, at: Date.now(),
      ...(mode === "legacy" ? {} : { operation: "resume", rebuilding: mode === "prepare", timeoutMs }),
    });
  });
  const read = () => store.transact(1, async (tx) => ({
    run: (await tx.get<YpWorkflowRun>("run", runId))!,
    active: tx.state.activeRunId,
    control: await tx.get("run-control", runId),
  }));
  const recover = (executionId = "previous", pauseUnconfirmed = false) =>
    service.runnerEvent(1, hostId, runId, "run.recovered", { executionId, pauseUnconfirmed }, randomUUID());
  return { service, store, actor, read, recover, preparationId, timeoutMs };
}

for (const mode of ["resume", "prepare", "legacy"] as const) {
  test(`an expired resume cannot authorize a delayed ${mode} launch before the recovery sweep`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { service, store, read, recover, preparationId, timeoutMs } = await interruptedResumeFixture(mode);
    t.mock.timers.tick(timeoutMs - 1);
    if (mode !== "legacy")
      assert.equal(await service.isCurrentRunCommand(1, runId, mode, preparationId), true);
    t.mock.timers.tick(1);
    if (mode !== "legacy")
      assert.equal(await service.isCurrentRunCommand(1, runId, mode, preparationId), false);
    const start = () => service.runnerEvent(1, hostId, runId, "run.started", {
      executionId: "late", ...(mode === "legacy" ? {} : { preparationId }),
    }, "delayed-start");
    assert.deepEqual(await start(), { launch: false });
    assert.deepEqual(await start(), { launch: false });
    assert.partialDeepStrictEqual(await read(), {
      active: runId, run: { status: "paused", executionId: "previous", pauseUnconfirmed: true },
    });
    await service.recoverRunControl(1);
    const events = await store.events(1, 0);
    assert.equal(events.filter((event) => event.type === "run.resume.expired").length, 1);
    assert.ok(!events.some((event) => event.type === "run.started"));
    if (mode !== "legacy") {
      await recover();
      assert.equal((await read()).run.pauseUnconfirmed, false);
    } else {
      assert.equal((await read()).run.pendingResumeExecutionId, "late");
    }
  });
}

test("a legacy start within its lease cannot expire again after the API restarts", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { service, read } = await interruptedResumeFixture("legacy");
  t.mock.timers.tick(299_999);
  assert.deepEqual(await service.runnerEvent(1, hostId, runId, "run.started", {
    executionId: "current",
  }, "on-time"), { launch: true });
  t.mock.timers.tick(1);
  await service.initialize();
  assert.partialDeepStrictEqual((await read()).run, { status: "running", executionId: "current" });
});

test("a broker acknowledgement before run.started does not extend the resume deadline", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { service, store, run } = await setup();
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = run.id;
    await tx.put("run", run.id, { ...run, status: "paused", executionId: "previous" });
  });
  await service.controlRun(1, { userId: 10, admin: false }, run.id, "resume");
  const read = () => store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", run.id));
  const preparationId = (await read())!.preparationId!;
  t.mock.timers.tick(workflowCommandTimeoutMs);
  assert.deepEqual(await service.runnerEvent(1, hostId, run.id, "run.started", {
    executionId: "late", preparationId,
  }, "late-after-ack"), { launch: false });
  assert.partialDeepStrictEqual(await read(), { status: "paused", executionId: "previous" });
});

test("a matching VM cleanup reconciles a resume abandoned by the API after its persisted timeout", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { service, read, recover, actor } = await interruptedResumeFixture();
  await service.initialize();
  t.mock.timers.tick(workflowCommandTimeoutMs);
  await recover();
  const result = await read();
  assert.equal(result.active, runId);
  assert.equal(result.control, undefined);
  assert.equal(result.run.status, "paused");
  assert.equal(result.run.pauseUnconfirmed, false);
  assert.equal(result.run.pendingResumeExecutionId, undefined);
  await service.controlRun(1, actor, runId, "cancel");
  assert.equal((await read()).active, null);
});

test("startup pauses an expired resume but waits for matching cleanup before confirming the stop", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { service, store, read, recover } = await interruptedResumeFixture();
  t.mock.timers.tick(workflowCommandTimeoutMs + 1);
  await service.initialize();
  assert.partialDeepStrictEqual((await read()).run, { status: "paused", pauseUnconfirmed: true });
  await recover("unrelated");
  await recover("previous", true);
  await service.recoverRunControl(1);
  assert.equal((await read()).run.pauseUnconfirmed, true);
  await recover();
  const { run, control, active } = await read();
  assert.equal(run.pauseUnconfirmed, false);
  assert.equal(run.pendingResumeExecutionId, undefined);
  assert.equal(active, runId);
  assert.equal(control, undefined);
  const events = await store.events(1, 0);
  assert.equal(events.filter((e) => e.type === "run.resume.expired").length, 1);
  assert.equal(events.filter((e) => e.type === "run.recovered").length, 1);
});

test("an abandoned legacy resume keeps its five-minute lease and allows a stop retry after expiry", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { service, read, actor } = await interruptedResumeFixture("legacy");
  t.mock.timers.tick(299_999);
  await service.initialize();
  const waiting = await read();
  assert.partialDeepStrictEqual(waiting.run, { status: "running", pendingResumeExecutionId: null });
  assert.partialDeepStrictEqual(waiting.control, { operation: "resume" });
  t.mock.timers.tick(1);
  await service.recoverRunControl(1);
  assert.partialDeepStrictEqual((await read()).run, { status: "paused", pauseUnconfirmed: true });
  service.broker.dispatchCommand = async () => ({
    data: { runId, operation: "pause", pauseConfirmed: true },
  });
  await service.controlRun(1, actor, runId, "pause");
  const { run, control } = await read();
  assert.equal(run.pauseUnconfirmed, false);
  assert.equal(run.pendingResumeExecutionId, undefined);
  assert.equal(control, undefined);
  assert.doesNotMatch(run.error ?? "", /retry pause/i);
});

test("a confirmed stop replaces interrupted preparation guidance but preserves other errors", async () => {
  const { store, service, run } = await setup();
  const actor = { userId: 10, admin: false };
  const read = async () => (await service.snapshot(1, actor)).runs[0];
  const preparationId = randomUUID();
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = run.id;
    await tx.put("run", run.id, { ...run, status: "queued", preparationId });
  });
  await service.runnerEvent(1, hostId, run.id, "run.recovered", {
    preparationId, preparationInterrupted: true, pauseUnconfirmed: true,
  }, "interrupted");
  assert.match((await read()).error!, /retry pause/i);
  service.broker.dispatchCommand = async () => ({
    data: { runId: run.id, operation: "pause", pauseConfirmed: true },
  });
  await service.controlRun(1, actor, run.id, "pause");
  const stopped = await read();
  assert.equal(stopped.pauseUnconfirmed, false);
  assert.match(stopped.error!, /resume.*rebuild/i);
  for (const error of ["The model call exceeded its budget.", "Runner failed to save the checkpoint."]) {
    await store.transact(1, (tx) => tx.put("run", run.id, { ...stopped, pauseUnconfirmed: true, error }));
    await service.controlRun(1, actor, run.id, "pause");
    assert.equal((await read()).error, error);
  }
});

test("an accepted modern resume with a delayed broker reply stays running after its deadline", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { service, read } = await interruptedResumeFixture();
  await service.runnerEvent(1, hostId, runId, "run.started", { executionId: "current" }, "start");
  t.mock.timers.tick(300_001);
  await service.initialize();
  const { run } = await read();
  assert.equal(run.status, "running");
  assert.equal(run.pendingResumeExecutionId, undefined);
  assert.equal(run.executionId, "current");
});

for (const receipt of ["run.failed", "run.recovered"] as const) {
  test(`a confirmed ${receipt} releases a restarted API's rebuild lease without waiting for the broker`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { service, actor, read, recover, preparationId } = await interruptedResumeFixture("prepare");
    const start = (executionId: string, attempt: string) => service.runnerEvent(
      1, hostId, runId, "run.started", { executionId, preparationId: attempt }, executionId,
    );
    assert.deepEqual(await start("current", preparationId), { launch: true });
    // The API restarts after accepting the execution but before the command reply.
    await service.initialize();
    await recover("previous");
    await service.runnerEvent(1, hostId, runId, "run.failed", {
      executionId: "current", pauseUnconfirmed: true,
    }, "client-exit");
    await service.recoverRunControl(1);
    assert.ok((await read()).control);
    await assert.rejects(service.controlRun(1, actor, runId, "resume"), /already in progress/);

    await service.runnerEvent(1, hostId, runId, receipt, {
      executionId: "current", pauseUnconfirmed: false,
    }, "confirmed-stop");
    const stopped = await read();
    assert.partialDeepStrictEqual(stopped.run, { status: "paused", pauseUnconfirmed: false });
    assert.equal(stopped.active, runId);
    assert.equal(stopped.control, undefined);
    service.broker.dispatchCommand = async ({ data }) => {
      const attempt = (data as { preparationId: string }).preparationId;
      assert.notEqual(attempt, preparationId);
      const decision = await start("retry", attempt);
      return { data: { accepted: decision?.launch } };
    };
    await service.controlRun(1, actor, runId, "resume");
    assert.partialDeepStrictEqual((await read()).run, { status: "running", executionId: "retry" });
  });
}

test("startup retires a saved resume control for a definitively stopped execution", async () => {
  const { service, store, read, actor } = await interruptedResumeFixture();
  const { run } = await read();
  delete run.pendingResumeExecutionId;
  delete run.preparationId;
  await store.transact(1, (tx) => tx.put("run", runId, {
    ...run, status: "paused", executionId: "stopped", pauseUnconfirmed: false,
  }));
  await service.initialize();
  assert.equal((await read()).control, undefined);
  await service.controlRun(1, actor, runId, "resume");
  assert.equal((await read()).run.status, "running");
});

test("early cleanup is used only when the interrupted resume expires without a replacement launch", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  for (const replacement of [false, true]) {
    const { service, read, recover } = await interruptedResumeFixture();
    await recover();
    t.mock.timers.tick(workflowCommandTimeoutMs - 1);
    await service.initialize();
    assert.partialDeepStrictEqual((await read()).run, {
      status: "running", pendingResumeExecutionId: null,
    });
    if (replacement) {
      const decision = await service.runnerEvent(
        1, hostId, runId, "run.started", { executionId: "new" }, "new-start",
      );
      assert.equal(decision?.launch, true);
    }
    t.mock.timers.tick(1);
    await service.recoverRunControl(1);
    const { run } = await read();
    assert.equal(run.status, replacement ? "running" : "paused");
    assert.equal(run.executionId, replacement ? "new" : "previous");
    assert.equal(run.pauseUnconfirmed, replacement ? undefined : false);
    assert.equal(run.pendingResumeExecutionId, undefined);
  }
});

test("delayed recovery cannot pause a resume in progress or its replacement execution", async () => {
  const { service, store, run } = await setup();
  const actor = { userId: 10, admin: false };
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    await tx.put("run", runId, {
      ...run, status: "paused", executionId: "old", pauseUnconfirmed: false,
    });
  });
  const recover = (executionId: string, pauseUnconfirmed: boolean, key: string) =>
    service.runnerEvent(1, hostId, runId, "run.recovered", { executionId, pauseUnconfirmed }, key);
  service.broker.dispatchCommand = async () => {
    // The old execution ID remains on the run until the start is accepted.
    await recover("old", true, "old-during-resume");
    assert.deepEqual(await service.runnerEvent(
      1, hostId, runId, "run.started", { executionId: "replacement" }, "replacement-start",
    ), { launch: true });
    return { data: { runId, operation: "resume", accepted: true } };
  };
  await service.controlRun(1, actor, runId, "resume");
  await recover("old", true, "old-failed");
  await recover("old", false, "old-stopped");
  await service.runnerEvent(1, hostId, runId, "run.recovered", { pauseUnconfirmed: true }, "untagged");
  const { workspace, runs } = await service.snapshot(1, actor);
  assert.equal(workspace.activeRunId, runId);
  assert.partialDeepStrictEqual(runs[0], { status: "running", executionId: "replacement" });
  assert.equal(runs[0].pauseUnconfirmed, undefined);
  assert.equal(runs[0].error, undefined);
  assert.ok(!(await store.events(1, 0)).some((event) => event.type === "run.recovered"));
  await recover("replacement", false, "current-stopped");
  assert.partialDeepStrictEqual((await service.snapshot(1, actor)).runs[0], {
    status: "paused", pauseUnconfirmed: false,
  });
});
test("a confirmed host restart reconciles a legacy recovery only for the resumed execution it interrupted", async () => {
  const { store, service, run } = await setup();
  const actor = { userId: 10, admin: false };
  const read = async () => (await service.snapshot(1, actor)).runs[0];
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    await tx.put("run", runId, { ...run, status: "paused", executionId: "initial" });
  });
  let launches = 0;
  service.broker.dispatchCommand = async () => {
    const executionId = `resumed-${++launches}`;
    await service.runnerEvent(1, hostId, runId, "run.started", { executionId }, executionId);
    return { data: { runId, operation: "resume" } };
  };
  const recover = (key: string) => service.runnerEvent(1, hostId, runId, "run.recovered", {}, key);
  await service.controlRun(1, actor, runId, "resume");
  await service.hostRestarted(randomUUID());
  await recover("delayed");
  assert.equal((await read()).status, "running");
  // Supersede that pending notice before the next real host registration.
  await service.runnerEvent(1, hostId, runId, "run.failed", { executionId: "resumed-1" }, "exit");
  await service.controlRun(1, actor, runId, "resume");
  await service.hostRestarted(hostId);
  await recover("delayed");
  assert.equal((await read()).status, "running");
  await recover("genuine-restart");
  const paused = await read();
  assert.equal(paused.status, "paused");
  assert.notEqual(paused.pauseUnconfirmed, false);
  assert.equal(paused.executionId, "resumed-2");
  assert.match(paused.error!, /restart/i);
  await service.controlRun(1, actor, runId, "resume");
  await recover("later-delayed");
  assert.equal((await read()).status, "running");
  assert.equal((await store.events(1, 0)).filter((e) => e.type === "run.recovered").length, 1);
});
test("legacy recovery pauses spending without inventing or clearing a stop confirmation", async () => {
  const { service, store, run } = await setup();
  const read = async () => (await service.snapshot(1, { userId: 10, admin: false })).runs[0];
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    await tx.put("run", runId, { ...run, executionId: "initial" });
  });
  await service.runnerEvent(1, hostId, runId, "run.recovered", {}, "legacy");
  assert.equal((await read()).status, "paused");
  assert.equal((await read()).pauseUnconfirmed, undefined);
  await service.runnerEvent(1, hostId, runId, "run.recovered", { pauseUnconfirmed: true }, "failed");
  await service.runnerEvent(1, hostId, runId, "run.recovered", { executionId: "initial" }, "no-result");
  assert.equal((await read()).pauseUnconfirmed, true);
  await service.runnerEvent(1, hostId, runId, "run.recovered", { pauseUnconfirmed: false }, "removed");
  assert.equal((await read()).pauseUnconfirmed, false);
});
test("an unacknowledged pause can be retried without resuming spending", async () => {
  const commands: unknown[] = [];
  const { store, service } = await setup(async ({ data }) => {
    commands.push(data.operation);
    if (commands.length === 1) throw new Error("VM unavailable");
    return { data: { runId, operation: data.operation, pauseConfirmed: true } };
  });
  const actor = { userId: 10, admin: false };
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
  });
  const pause = () => service.controlRun(1, actor, runId, "pause");
  const snapshot = async () => (await service.snapshot(1, actor)).runs[0];
  await assert.rejects(pause(), /VM unavailable/);
  const uncertain = await snapshot();
  assert.equal(uncertain.status, "paused");
  assert.equal(uncertain.pauseUnconfirmed, true);
  await pause();
  const confirmed = await snapshot();
  assert.equal(confirmed.status, "paused");
  assert.equal(confirmed.pauseUnconfirmed, false);
  assert.equal(confirmed.budgetMicros, uncertain.budgetMicros);
  assert.deepEqual(commands, ["pause", "pause"]);
});
test("cancelling a confirmed stop releases the workspace without a second acknowledgement from a legacy VM", async () => {
  for (const stoppedBy of ["exit", "pause"] as const) {
    const { store, service, actor, asset } = await approvalFixture();
    const run = await service.draftRun(1, actor, "trial", [asset.id]);
    await service.startRun(1, actor, run.id);
    const execution = { executionId: "stopped" };
    await service.runnerEvent(1, hostId, run.id, "run.started", execution, "start");
    const dispatch = service.broker.dispatchCommand;
    const operations: string[] = [];
    service.broker.dispatchCommand = async (command) => {
      if (command.messageType !== "workflow.control") return dispatch(command);
      const { operation } = command.data as { operation: string };
      operations.push(operation);
      return { data: { runId: run.id, operation, ...(operation === "pause" ? { pauseConfirmed: true } : {}) } };
    };
    if (stoppedBy === "exit")
      await service.runnerEvent(1, hostId, run.id, "run.failed", {
        ...execution, pauseUnconfirmed: false,
      }, "exit");
    else await service.controlRun(1, actor, run.id, "pause");
    await service.controlRun(1, actor, run.id, "cancel");
    assert.deepEqual(operations, stoppedBy === "exit" ? [] : ["pause"]);
    const cancelled = await store.transact(1, async (tx) => {
      assert.equal(tx.state.activeRunId, null);
      assert.equal(await tx.get("run-control", run.id), undefined);
      return tx.get<YpWorkflowRun>("run", run.id);
    });
    assert.equal(cancelled?.status, "cancelled");
    assert.ok(cancelled?.completedAt);
    const events = await store.events(1, 0);
    assert.deepEqual(events.filter((e) => e.type.startsWith("run.cancel")).map((e) => e.type),
      ["run.cancel", "run.cancel.confirmed"]);
    const next = await service.draftRun(1, actor, "trial", [asset.id]);
    await service.startRun(1, actor, next.id);
    assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, next.id);
  }
});

test("cancellation uses a legacy VM's serialized pause when the stop suppresses the exit event", async () => {
  const { store, service, actor, asset } = await approvalFixture();
  const trial = await service.draftRun(1, actor, "trial", [asset.id]);
  await service.startRun(1, actor, trial.id);
  await service.runnerEvent(1, hostId, trial.id, "run.started", { executionId: "active" }, "start");
  const registry = new VmBrokerRegistry();
  const connect = (capabilities: Record<string, unknown> = {}) => registry.bindConnection({
    vmHostId: hostId, connectionId: randomUUID(),
    workflowCancelConfirmation: capabilities.workflowCancelConfirmation === true,
    workflowSerializedPreparations: capabilities.workflowSerializedPreparations === true,
    socket: { readyState: 1, close() {} } as unknown as WebSocket,
  });
  connect(new HostRegistrar().capabilities());
  assert.equal(registry.supportsConfirmedCancellation(hostId), true);
  assert.equal(registry.supportsSerializedPreparations(hostId), true);
  connect(); // A replacement connection from the previous VM version.
  assert.equal(registry.supportsSerializedPreparations(hostId), false);
  service.broker.supportsConfirmedCancellation = (id) => registry.supportsConfirmedCancellation(id);
  const dispatch = service.broker.dispatchCommand;
  const operations: string[] = [];
  service.broker.dispatchCommand = async (command) => {
    if (command.messageType !== "workflow.control") return dispatch(command);
    const { operation } = command.data as { operation: string };
    operations.push(operation);
    const pending = await service.snapshot(1, actor);
    assert.equal(pending.workspace.activeRunId, trial.id);
    assert.equal(pending.runs.find((run) => run.id === trial.id)?.status, "paused");
    return { data: { runId: trial.id, operation, ...(operation === "pause" ? { pauseConfirmed: true } : {}) } };
  };
  await service.controlRun(1, actor, trial.id, "cancel");
  assert.deepEqual(operations, ["pause"]);
  const snapshot = await service.snapshot(1, actor);
  assert.equal(snapshot.workspace.activeRunId, null);
  const cancelled = snapshot.runs.find((run) => run.id === trial.id);
  assert.equal(cancelled?.status, "cancelled");
  assert.ok(cancelled.completedAt);
  assert.equal((await store.events(1, 0)).filter((e) => e.type === "run.cancel.confirmed").length, 1);
  const next = await service.draftRun(1, actor, "trial", [asset.id]);
  await service.startRun(1, actor, next.id);
  assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, next.id);
});

test("an unverifiable legacy cancellation stays retryable until a capable host confirms the stop", async () => {
  const { service, store, run } = await setup();
  const actor = { userId: 10, admin: false };
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    await tx.put("run", runId, { ...run, executionId: "current" });
  });
  service.broker.supportsConfirmedCancellation = () => false;
  for (const data of [
    { operation: "pause", runId },
    { operation: "pause", runId: randomUUID(), pauseConfirmed: true },
  ]) {
    service.broker.dispatchCommand = async () => ({ data });
    await assert.rejects(service.controlRun(1, actor, runId, "cancel"), { code: "cancel_unconfirmed" });
    const pending = await service.snapshot(1, actor);
    assert.equal(pending.workspace.activeRunId, runId);
    assert.partialDeepStrictEqual(pending.runs[0], { status: "paused", pauseUnconfirmed: true });
  }
  service.broker.supportsConfirmedCancellation = () => true;
  service.broker.dispatchCommand = async () => ({ data: { runId, operation: "cancel", cancelConfirmed: true } });
  await service.controlRun(1, actor, runId, "cancel");
  assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, null);
});

test("previously locked terminal cancellations can be verified by a legacy pause without reopening the run", async () => {
  const { service, store, run } = await setup();
  const actor = { userId: 10, admin: false };
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    await tx.put("run", runId, { ...run, status: "cancelled", executionId: "current" });
  });
  service.broker.supportsConfirmedCancellation = () => false;
  service.broker.dispatchCommand = async ({ data }) => {
    assert.partialDeepStrictEqual(data, { operation: "pause", runId });
    assert.equal((await service.snapshot(1, actor)).runs[0].status, "cancelled");
    return { data: { runId, operation: "pause", pauseConfirmed: true } };
  };
  await service.controlRun(1, actor, runId, "cancel");
  assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, null);
});

test("an interrupted preparation confirms cancellation after a lost broker acknowledgement", async () => {
  const { store, service, actor, asset } = await approvalFixture();
  const trial = await service.draftRun(1, actor, "trial", [asset.id]);
  await service.startRun(1, actor, trial.id);
  const dispatch = service.broker.dispatchCommand;
  service.broker.dispatchCommand = async (command) => {
    if (command.messageType === "workflow.control") throw new Error("broker disconnected");
    return dispatch(command);
  };
  await assert.rejects(service.controlRun(1, actor, trial.id, "cancel"), /broker disconnected/);
  const run = await store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", trial.id));
  assert.equal(run?.status, "cancelled");
  assert.equal(run.pendingResumeExecutionId, null);
  assert.ok(run.preparationId);
  const interrupted = {
    preparationId: run.preparationId, executionId: randomUUID(),
    preparationInterrupted: true, pauseUnconfirmed: false,
  };
  const recover = (data: Record<string, YpWorkflowJson>, key = randomUUID()) =>
    service.runnerEvent(1, hostId, trial.id, "run.recovered", data, key);
  for (const data of [
    { ...interrupted, preparationId: randomUUID() },
    { ...interrupted, pauseUnconfirmed: true },
    { ...interrupted, launchFailed: true },
    { preparationInterrupted: true, pauseUnconfirmed: false, executionId: randomUUID() },
  ]) {
    await recover(data);
    assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, trial.id);
  }
  const key = randomUUID();
  await recover(interrupted, key);
  const snapshot = await service.snapshot(1, actor);
  assert.equal(snapshot.workspace.activeRunId, null);
  const cancelled = snapshot.runs.find((item) => item.id === trial.id);
  assert.ok(cancelled?.completedAt);
  assert.equal(cancelled.preparationId, undefined);
  assert.equal(cancelled.pendingResumeExecutionId, undefined);
  const next = await service.draftRun(1, actor, "trial", [asset.id]);
  await service.startRun(1, actor, next.id);
  await recover(interrupted, key);
  assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, next.id);
  assert.equal((await store.events(1, 0)).filter((e) => e.type === "run.cancel.confirmed").length, 1);
});

test("cancelling an in-flight legacy resume keeps the lock until replacement cleanup", async () => {
  const { store, service, actor, asset } = await approvalFixture();
  const trial = await service.draftRun(1, actor, "trial", [asset.id]);
  const next = await service.draftRun(1, actor, "trial", [asset.id]);
  await service.startRun(1, actor, trial.id);
  const event = (type: string, executionId: string) =>
    service.runnerEvent(1, hostId, trial.id, type, { executionId }, randomUUID());
  await event("run.started", "previous");
  await event("run.failed", "previous");
  const dispatch = service.broker.dispatchCommand;
  const resuming = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  service.broker.dispatchCommand = async (command) => {
    if (command.messageType !== "workflow.control") return dispatch(command);
    const { operation } = command.data as { operation: string };
    if (operation === "resume") {
      resuming.resolve();
      await release.promise;
    }
    return { data: { runId: trial.id, operation } };
  };
  const resume = service.controlRun(1, actor, trial.id, "resume");
  await resuming.promise;
  await service.controlRun(1, actor, trial.id, "cancel");
  const locked = async () => {
    assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, trial.id);
    await assert.rejects(service.startRun(1, actor, next.id), /active run/);
  };
  await locked();
  const pending = await store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", trial.id));
  assert.ok(pending?.preparationId);
  await service.runnerEvent(1, hostId, trial.id, "run.recovered", {
    preparationId: pending.preparationId, executionId: randomUUID(),
    preparationInterrupted: true, pauseUnconfirmed: false,
  }, "not-initial-preparation");
  await locked();
  await event("run.failed", "previous");
  await locked();
  assert.deepEqual(await event("run.started", "replacement"), { launch: false });
  release.resolve();
  await resume;
  await event("run.completed", "previous");
  await event("run.failed", "unrelated");
  await service.runnerEvent(1, hostId, trial.id, "run.failed", {}, "untagged");
  await locked();
  await event("run.failed", "replacement");
  await locked();
  await service.runnerEvent(1, hostId, trial.id, "run.recovered", {
    executionId: "replacement", pauseUnconfirmed: false,
  }, "replacement-cleanup");
  await service.startRun(1, actor, next.id);
  await event("run.completed", "replacement");
  const snapshot = await service.snapshot(1, actor);
  assert.equal(snapshot.workspace.activeRunId, next.id);
  assert.equal(snapshot.runs.find((run) => run.id === trial.id)?.status, "cancelled");
  assert.equal((await store.events(1, 0)).filter((e) => e.type === "run.cancel.confirmed").length, 1);
});

test("a failed execution without cleanup evidence cannot confirm a pause or cancellation", async () => {
  const { service, store, run } = await setup();
  const actor = { userId: 10, admin: false };
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = run.id;
    await tx.put("run", run.id, { ...run, executionId: "current" });
  });
  const event = (type: string, data: Record<string, YpWorkflowJson>) =>
    service.runnerEvent(1, hostId, run.id, type, { executionId: "current", ...data }, randomUUID());
  await event("run.failed", {});
  assert.partialDeepStrictEqual((await service.snapshot(1, actor)).runs[0], {
    status: "paused", pauseUnconfirmed: true,
  });
  service.broker.dispatchCommand = async () => { throw new Error("stop not acknowledged"); };
  await assert.rejects(service.controlRun(1, actor, run.id, "cancel"), /stop not acknowledged/);
  await event("run.failed", {});
  await event("run.failed", { pauseUnconfirmed: true });
  assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, run.id);
  await event("run.recovered", { pauseUnconfirmed: false });
  assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, null);
});

test("legacy or mismatched cancellation replies never replace confirmation from the current execution", async () => {
  const { service, store, run } = await setup();
  const actor = { userId: 10, admin: false };
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    await tx.put("run", runId, { ...run, executionId: "current" });
  });
  const legacy = { runId, operation: "cancel" };
  for (const data of [
    legacy,
    { ...legacy, pauseConfirmed: true },
    { ...legacy, cancelConfirmed: false },
    { ...legacy, cancelConfirmed: true, runId: randomUUID() },
    { ...legacy, cancelConfirmed: true, operation: "pause" },
  ]) {
    service.broker.dispatchCommand = async () => ({ ok: true, data });
    await service.controlRun(1, actor, runId, "cancel");
    assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, runId);
  }
  await service.runnerEvent(1, hostId, runId, "run.completed", { executionId: "current" }, "exit");
  const snapshot = await service.snapshot(1, actor);
  assert.equal(snapshot.workspace.activeRunId, null);
  assert.equal(snapshot.runs[0].status, "cancelled");
});

test("retrying a timed-out cancellation releases the active run only after the VM acknowledges", async () => {
  const { service, actor, store, asset } = await approvalFixture();
  const trial = await service.draftRun(1, actor, "trial", [asset.id]);
  await service.startRun(1, actor, trial.id);
  const dispatch = service.broker.dispatchCommand;
  let attempts = 0;
  service.broker.dispatchCommand = async (command) => {
    if (command.messageType === "workflow.control") {
      assert.partialDeepStrictEqual(command.data, { operation: "cancel", runId: trial.id });
      if (++attempts === 1) throw new Error("VM command timed out");
      return { data: { runId: trial.id, operation: "cancel", cancelConfirmed: true } };
    }
    return dispatch(command);
  };
  const cancel = () => service.controlRun(1, actor, trial.id, "cancel");
  await assert.rejects(cancel(), /timed out/);
  const pending = await service.snapshot(1, actor);
  assert.equal(pending.workspace.activeRunId, trial.id);
  assert.equal(pending.runs.find((r) => r.id === trial.id)?.status, "cancelled");
  await assert.rejects(service.controlRun(1, actor, trial.id, "resume"), /terminal/);
  await cancel();
  assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, null);
  assert.equal((await store.events(1, 0)).filter((e) => e.type === "run.cancel.confirmed").length, 1);
  await assert.rejects(cancel(), /Only the active run/);
  assert.equal(attempts, 2);
  const next = await service.draftRun(1, actor, "trial", [asset.id]);
  await service.startRun(1, actor, next.id);
  assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, next.id);
});
test("a previous exit cannot confirm a legacy resume that launches despite a declined start", async () => {
  const { store, service, run } = await setup();
  const actor = { userId: 10, admin: false };
  const read = async () => (await service.snapshot(1, actor)).runs[0];
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = run.id;
    await tx.put("run", run.id, { ...run, status: "paused", executionId: "old" });
  });
  const exit = (executionId: string, key: string) =>
    service.runnerEvent(1, hostId, run.id, "run.failed", { executionId }, key);
  service.broker.dispatchCommand = async () => {
    await exit("old", "old-exit");
    const decision = await service.runnerEvent(
      1, hostId, run.id, "run.started", { executionId: "new" }, "late-start",
    );
    assert.deepEqual(decision, { launch: false });
    return { ok: true, data: { runId: run.id, operation: "resume" } };
  };
  await assert.rejects(service.controlRun(1, actor, run.id, "resume"), {
    code: "resume_unconfirmed",
  });
  assert.partialDeepStrictEqual(await read(), { status: "paused", pauseUnconfirmed: true });
  await exit("old", "another-old-exit");
  await exit("unrelated", "unrelated-exit");
  await service.runnerEvent(1, hostId, run.id, "run.recovered", {
    executionId: "old", pauseUnconfirmed: false,
  }, "old-recovery");
  assert.equal((await read()).pauseUnconfirmed, true);
  await exit("new", "new-exit");
  assert.equal((await read()).pauseUnconfirmed, true);
  await service.runnerEvent(1, hostId, run.id, "run.recovered", {
    executionId: "new", pauseUnconfirmed: false,
  }, "new-recovery");
  assert.partialDeepStrictEqual(await read(), { status: "paused", pauseUnconfirmed: false });
});
for (const resolvedBy of ["decline", "cleanup", "exit", "pause", "cancel", "disconnect"] as const) {
  test(`delayed completion keeps the workspace locked until resume is resolved by ${resolvedBy}`, async (t) => {
    if (resolvedBy === "disconnect") t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { store, service, actor, asset } = await approvalFixture();
    const run = await service.draftRun(1, actor, "trial", [asset.id]);
    const next = await service.draftRun(1, actor, "trial", [asset.id]);
    await service.startRun(1, actor, run.id);
    const event = (type: string, executionId: string, key: string, confirmed = false) =>
      service.runnerEvent(1, hostId, run.id, type, {
        executionId, ...(confirmed ? { pauseUnconfirmed: false } : {}),
      }, key);
    await event("run.started", "previous", "first");
    await service.controlRun(1, actor, run.id, "pause");
    const checkLocked = async () => {
      const { workspace, runs } = await service.snapshot(1, actor);
      assert.equal(workspace.activeRunId, run.id);
      const current = runs.find((item) => item.id === run.id)!;
      assert.equal(current.status, "paused");
      assert.equal(current.pauseUnconfirmed, true);
      assert.equal(current.completionPendingStop, true);
      assert.equal(current.completedAt, undefined);
      assert.equal((await store.events(1, 0)).some((e) => e.type === "run.completed"), false);
      await assert.rejects(service.startRun(1, actor, next.id), /active run/);
    };
    const dispatch = service.broker.dispatchCommand;
    const resuming = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<void>();
    service.broker.supportsConfirmedCancellation = () => false;
    service.broker.dispatchCommand = async (command) => {
      if (command.messageType !== "workflow.control") return dispatch(command);
      const { operation } = command.data as { operation: string };
      if (operation === "pause") {
        if (resolvedBy === "cancel") await event("run.recovered", "replacement", "stop", true);
        return { data: { runId: run.id, operation, pauseConfirmed: true } };
      }
      resuming.resolve();
      await reply.promise;
      if (resolvedBy === "disconnect") throw new Error("broker disconnected");
      return { data: { runId: run.id, operation, ...(resolvedBy === "decline" ? { accepted: false } : {}) } };
    };
    const resume = service.controlRun(1, actor, run.id, "resume");
    await resuming.promise;
    await event("run.completed", "previous", "previous-completion");
    await checkLocked();
    const lateStart = async () =>
      assert.deepEqual(await event("run.started", "replacement", "late-start"), { launch: false });
    if (resolvedBy !== "disconnect") await lateStart();
    reply.resolve();
    if (resolvedBy === "disconnect") {
      await assert.rejects(resume, /broker disconnected/);
      await event("run.recovered", "previous", "prior-cleanup", true);
      t.mock.timers.tick(workflowCommandTimeoutMs + 1);
      await service.recoverRunControl(1);
      await checkLocked();
      await lateStart();
    } else {
      await assert.rejects(resume, {
        code: resolvedBy === "decline" ? "resume_declined" : "resume_unconfirmed",
      });
    }
    if (resolvedBy !== "decline") {
      await event("run.recovered", "previous", "old-cleanup", true);
      await event("run.failed", "replacement", "client-exit");
      await checkLocked();
      await assert.rejects(service.controlRun(1, actor, run.id, "resume"), /confirm.*stop/i);
      if (resolvedBy === "pause" || resolvedBy === "cancel")
        await service.controlRun(1, actor, run.id, resolvedBy);
      else if (resolvedBy === "exit") await event("run.completed", "replacement", "replacement-exit");
      else await event("run.recovered", "replacement", "cleanup", true);
    }
    const { workspace, runs } = await service.snapshot(1, actor);
    assert.equal(workspace.activeRunId, null);
    const completed = runs.find((item) => item.id === run.id)!;
    assert.equal(completed.status, resolvedBy === "cancel" ? "cancelled" : "completed");
    assert.ok(completed.completedAt);
    assert.equal(completed.error, undefined);
    assert.equal(completed.completionPendingStop, undefined);
    assert.equal(await store.transact(1, (tx) => tx.get("run-control", run.id)), undefined);
    const terminal = (await store.events(1, 0)).filter((e) =>
      e.type === "run.completed" || e.type === "run.cancel.confirmed");
    assert.deepEqual(terminal.map((e) => e.type), [resolvedBy === "cancel" ? "run.cancel.confirmed" : "run.completed"]);
    await service.startRun(1, actor, next.id);
    assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, next.id);
  });
}
test("a resume refused by the ownership check after expiry cannot confirm the old execution stopped", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { store, service, run } = await setup();
  const actor = { userId: 10, admin: false };
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = run.id;
    await tx.put("run", run.id, { ...run, status: "paused", executionId: "previous" });
  });
  service.broker.dispatchCommand = async ({ data }) => {
    t.mock.timers.tick(workflowCommandTimeoutMs + 1);
    const { preparationId } = data as { preparationId: string };
    const current = await service.isCurrentRunCommand(1, run.id, "resume", preparationId);
    assert.equal(current, false);
    return { data: { runId: run.id, operation: "resume", accepted: false } };
  };
  await assert.rejects(service.controlRun(1, actor, run.id, "resume"), { code: "resume_declined" });
  const { workspace, runs } = await service.snapshot(1, actor);
  assert.equal(workspace.activeRunId, run.id);
  assert.partialDeepStrictEqual(runs[0], { status: "paused", pauseUnconfirmed: true });
});

test("a late completion after resume disconnect waits for a confirmed stop", async () => {
  const { store, service, run } = await setup();
  const actor = { userId: 10, admin: false };
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = run.id;
    await tx.put("run", run.id, { ...run, status: "paused", executionId: "previous" });
  });
  service.broker.dispatchCommand = async () => { throw new Error("broker disconnected"); };
  await assert.rejects(service.controlRun(1, actor, run.id, "resume"), /broker disconnected/);
  const read = async () => service.snapshot(1, actor);
  assert.partialDeepStrictEqual((await read()).runs[0], {
    status: "paused", pendingResumeExecutionId: null, pauseUnconfirmed: true,
  });
  const complete = () => service.runnerEvent(1, hostId, run.id, "run.completed", {
    executionId: "previous",
  }, "delayed-success");
  await complete();
  await complete();
  const pending = await read();
  assert.equal(pending.workspace.activeRunId, run.id);
  assert.equal(pending.runs[0].completionPendingStop, true);
  assert.equal(pending.runs[0].completedAt, undefined);
  const events = async () => (await store.events(1, 0)).map((e) => e.type)
    .filter((type) => type.startsWith("run.complet"));
  assert.deepEqual(await events(), ["run.completion.pending"]);
  await assert.rejects(service.controlRun(1, actor, run.id, "resume"), /confirm.*stop/i);
  service.broker.dispatchCommand = async () => ({
    data: { runId: run.id, operation: "pause", pauseConfirmed: true },
  });
  await service.controlRun(1, actor, run.id, "pause");
  const finished = await read();
  assert.equal(finished.workspace.activeRunId, null);
  assert.equal(finished.runs[0].status, "completed");
  assert.equal(finished.runs[0].error, undefined);
  await complete();
  assert.deepEqual(await events(), ["run.completion.pending", "run.completed"]);
});

for (const proof of ["none", "wrong run", "previous pause", "late confirmation", "failed", "recovered"] as const) {
  test(`a declined resume checks previous container cleanup evidence (${proof})`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { store, service, run } = await setup();
    const actor = { userId: 10, admin: false };
    await store.transact(1, async (tx) => {
      tx.state.activeRunId = run.id;
      await tx.put("run", run.id, {
        ...run, status: "paused", executionId: "previous", pauseUnconfirmed: proof !== "previous pause",
      });
    });
    service.broker.dispatchCommand = async () => {
      if (proof === "late confirmation") t.mock.timers.tick(workflowCommandTimeoutMs + 1);
      if (proof === "failed" || proof === "recovered")
        await service.runnerEvent(1, hostId, run.id, `run.${proof}`, {
          executionId: "previous", pauseUnconfirmed: false,
        }, "previous-cleanup");
      return { data: {
        runId: proof === "wrong run" ? randomUUID() : run.id, operation: "resume", accepted: false,
        ...(proof === "wrong run" || proof === "late confirmation" ? { pauseConfirmed: true } : {}),
      } };
    };
    await assert.rejects(service.controlRun(1, actor, run.id, "resume"), { code: "resume_declined" });
    const read = async () => (await service.snapshot(1, actor)).runs[0];
    assert.equal((await read()).pauseUnconfirmed, proof === "none" || proof === "wrong run");
    await service.runnerEvent(1, hostId, run.id, "run.recovered", {
      executionId: "previous", pauseUnconfirmed: false,
    }, "later-cleanup");
    assert.equal((await read()).pauseUnconfirmed, false);
  });
}

test("a declined resume pauses a provisional run without reopening a completed one", async () => {
  for (const completed of [false, true]) {
    const { store, service, run } = await setup();
    const actor = { userId: 10, admin: false };
    await store.transact(1, async (tx) => {
      tx.state.activeRunId = run.id;
      await tx.put("run", run.id, { ...run, status: "paused" });
    });
    service.broker.dispatchCommand = async () => {
      if (completed)
        await service.runnerEvent(1, hostId, run.id, "run.completed", {}, "prior-completion");
      return { data: { runId: run.id, operation: "resume", accepted: false } };
    };
    await assert.rejects(service.controlRun(1, actor, run.id, "resume"), {
      code: "resume_declined",
    });
    const { workspace, runs } = await service.snapshot(1, actor);
    assert.equal(workspace.activeRunId, completed ? null : run.id);
    assert.equal(runs[0].status, completed ? "completed" : "paused");
    if (completed) assert.equal(runs[0].error, undefined);
    else {
      assert.equal(runs[0].pauseUnconfirmed, true);
      assert.match(runs[0].error!, /did not resume/);
    }
  }
});
for (const timing of ["during dispatch", "after disconnect", "after deadline", "superseded"] as const) {
  test(`a cleanup receipt for an unacknowledged resume is scoped to its attempt (${timing})`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { store, service, run } = await setup();
    const actor = { userId: 10, admin: false };
    await store.transact(1, async (tx) => {
      tx.state.activeRunId = runId;
      await tx.put("run", runId, { ...run, status: "paused", executionId: "previous" });
    });
    const read = async () => (await service.snapshot(1, actor)).runs[0];
    const cleanup = () => service.runnerEvent(1, hostId, runId, "run.recovered", {
      executionId: "previous", pauseUnconfirmed: false,
    }, "verified-cleanup");
    service.broker.dispatchCommand = async () => {
      if (timing === "during dispatch") await cleanup();
      throw new Error("broker disconnected");
    };
    await assert.rejects(service.controlRun(1, actor, runId, "resume"), /broker disconnected/);
    if (timing === "after disconnect" || timing === "superseded") await cleanup();
    await service.initialize();
    t.mock.timers.tick(workflowCommandTimeoutMs - 1);
    await service.recoverRunControl(1);
    assert.partialDeepStrictEqual(await read(), {
      status: "paused", pauseUnconfirmed: true, pendingResumeExecutionId: null,
    });
    if (timing === "superseded") {
      service.broker.dispatchCommand = async () => {
        await service.runnerEvent(1, hostId, runId, "run.started", { executionId: "new" }, "retry");
        return { data: { accepted: true } };
      };
      await service.controlRun(1, actor, runId, "resume");
    }
    t.mock.timers.tick(1);
    await service.recoverRunControl(1);
    if (timing === "after deadline") {
      assert.equal((await read()).pauseUnconfirmed, true);
      await cleanup();
    }
    const result = await read();
    if (timing === "superseded") {
      assert.partialDeepStrictEqual(result, { status: "running", executionId: "new" });
      assert.equal(result.pauseUnconfirmed, undefined);
    } else {
      assert.partialDeepStrictEqual(result, { status: "paused", pauseUnconfirmed: false });
      assert.equal(result.preparationId, undefined);
      await service.controlRun(1, actor, runId, "cancel");
      assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, null);
    }
    assert.equal(result.pendingResumeExecutionId, undefined);
    assert.equal(await store.transact(1, (tx) => tx.get("run-control", runId)), undefined);
  });
}

test("an unacknowledged resume returns to a spending pause and can be retried", async () => {
  const { store, service } = await setup(async () => {
    throw new Error("offline");
  });
  await store.transact(1, async (tx) => {
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    run.status = "paused";
    await tx.put("run", runId, run);
    tx.state.activeRunId = runId;
  });
  await assert.rejects(
    service.controlRun(1, { userId: 10, admin: false }, runId, "resume"),
    /offline/,
  );
  assert.equal(
    (await store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", runId)))
      ?.status,
    "paused",
  );
  assert.equal(
    await store.transact(1, (tx) => tx.get("run-control", runId)),
    undefined,
  );
});
test("an unavailable VM cannot silently commit graph settings that were never written", async () => {
  const { store, service } = await setup(async () => {
    throw new Error("offline");
  });
  const before = await store.transact(1, async (tx) => tx.state),
    graph = structuredClone(before.graph);
  graph.nodes[0].models.default = "changed";
  await assert.rejects(
    service.updateGraph(
      1,
      { userId: 10, admin: false },
      graph,
      before.revision,
    ),
    /offline/,
  );
  assert.deepEqual(await store.transact(1, async (tx) => tx.state), before);
});
test("completion releases the active run with only optional search holds, while other outstanding requests keep it paused", async () => {
  for (const blocking of [false, true]) {
    const { store, service } = await setup();
    await store.transact(1, async (tx) => {
      const run = (await tx.get<YpWorkflowRun>("run", runId))!;
      run.followupTimeoutReservedMicros = 11880;
      run.reservedMicros = 11880 + (blocking ? 1000 : 0);
      tx.state.activeRunId = runId;
      tx.state.reservedMicros = run.reservedMicros;
      await tx.put("run", runId, run);
    });
    await service.runnerEvent(1, hostId, runId, "run.completed", {}, "finish");
    await store.transact(1, async (tx) => {
      const run = (await tx.get<YpWorkflowRun>("run", runId))!;
      assert.equal(run.status, blocking ? "paused" : "completed");
      if (blocking) assert.equal(run.pauseUnconfirmed, false);
      assert.equal(tx.state.activeRunId, blocking ? runId : null);
      assert.equal(tx.state.reservedMicros, run.reservedMicros);
    });
  }
});

test("old container exits and duplicate events cannot corrupt a resumed run", async () => {
  const { store, service } = await setup();
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
  });
  await service.runnerEvent(
    1,
    hostId,
    runId,
    "run.started",
    { executionId: "new" },
    "start-new",
  );
  await service.runnerEvent(
    1,
    hostId,
    runId,
    "run.failed",
    { executionId: "old", error: "old exit" },
    "exit-old",
  );
  assert.equal(
    (await store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", runId)))
      ?.status,
    "running",
  );
  await service.runnerEvent(
    1,
    hostId,
    runId,
    "run.completed",
    { executionId: "new" },
    "complete-new",
  );
  await service.runnerEvent(
    1,
    hostId,
    runId,
    "run.failed",
    { executionId: "new" },
    "late-failure",
  );
  assert.equal(
    (await store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", runId)))
      ?.status,
    "completed",
  );
  assert.equal(
    await store.transact(1, async (tx) => tx.state.activeRunId),
    null,
  );
});
test("resuming requires reconciliation and records explicit increases to the approved cap", async () => {
  const { store, service } = await setup();
  await store.transact(1, async (tx) => {
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    run.status = "paused";
    await tx.put("run", runId, run);
    tx.state.activeRunId = runId;
    await tx.put("usage", "pending", { runId, status: "unknown" });
  });
  await assert.rejects(
    service.controlRun(
      1,
      { userId: 10, admin: false },
      runId,
      "resume",
      6_000_000_000,
    ),
    /Reconcile/,
  );
  await store.transact(1, (tx) => tx.remove("usage", "pending"));
  await service.controlRun(
    1,
    { userId: 10, admin: false },
    runId,
    "resume",
    6_000_000_000,
  );
  assert.equal(
    (await store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", runId)))
      ?.budgetMicros,
    6_000_000_000,
  );
  assert.ok(
    (await store.events(1, 0)).some((e) => e.type === "run.allowance.approved"),
  );
});

test("execution failures retain the active run and resume with the same paid request identity", async () => {
  const { store, service } = await setup();
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
  });
  await service.runnerEvent(
    1,
    hostId,
    runId,
    "run.started",
    { executionId: "first" },
    "first-start",
  );
  await service.runnerEvent(
    1,
    hostId,
    runId,
    "run.failed",
    { executionId: "first", error: "Disk temporarily unavailable" },
    "first-fail",
  );
  const failed = (await store.transact(1, (tx) =>
    tx.get<YpWorkflowRun>("run", runId),
  ))!;
  assert.equal(failed.status, "paused");
  assert.equal(failed.completedAt, undefined);
  assert.equal(
    await store.transact(1, async (tx) => tx.state.activeRunId),
    runId,
  );
  await service.controlRun(1, { userId: 10, admin: false }, runId, "resume");
  const resumed = (await store.transact(1, (tx) =>
    tx.get<YpWorkflowRun>("run", runId),
  ))!;
  assert.equal(resumed.status, "running");
  assert.equal(resumed.sourceHash, failed.sourceHash);
  assert.equal(resumed.id, failed.id);
});
test("agent messages persist with timestamps and bounded history without replacing parent progress", async () => {
  const { store, service } = await setup();
  const send = (data: Record<string, YpWorkflowJson>, key: string) =>
    service.runnerEvent(
      1,
      hostId,
      runId,
      "node.progress",
      { nodeId: "analyze", executionId: "current", ...data },
      key,
    );
  const read = async () =>
    (await store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", runId)))!;
  await service.runnerEvent(
    1,
    hostId,
    runId,
    "run.started",
    { executionId: "current" },
    "started",
  );
  await send({ processed: 2, total: 5, failedRecords: 1 }, "parent");
  await send(
    {
      processed: 0,
      total: 1,
      child: "evidence",
      message: "Checking evidence for Records Clerk",
    },
    "child",
  );
  const initial = await read();
  assert.equal(initial.nodeStates.analyze.processed, 2);
  assert.equal(initial.nodeStates.analyze.total, 5);
  assert.equal(initial.nodeStates.analyze.failedRecords, 1);
  assert.equal(
    initial.nodeStates.analyze.message,
    "Checking evidence for Records Clerk",
  );
  assert.ok(Number.isFinite(Date.parse(initial.nodeStates.analyze.updatedAt!)));
  assert.equal(initial.childStates?.["analyze:evidence"].processed, 0);
  assert.equal(initial.agentMessages?.length, 2);
  assert.equal(
    (await store.events(1, 0)).at(-1)?.data.message,
    initial.nodeStates.analyze.message,
  );
  await send(
    { processed: 1, total: 1, message: "Duplicate delivery" },
    "child",
  );
  await send(
    { processed: 1, total: 1, message: "Old execution", executionId: "old" },
    "old",
  );
  await send(
    { nodeId: "unrelated", processed: 1, total: 1, message: "Other node" },
    "other",
  );
  assert.deepEqual((await read()).nodeStates, initial.nodeStates);
  assert.deepEqual((await read()).agentMessages, initial.agentMessages);
  for (let i = 0; i < 55; i++)
    await send(
      { processed: 0, total: 1, child: "evidence", message: `Update ${i}` },
      `update:${i}`,
    );
  assert.equal((await read()).agentMessages?.length, 50);
  assert.equal((await read()).agentMessages?.[0].message, "Update 5");
  await send({ processed: 5, total: 5, complete: true }, "done");
  const completed = await read();
  assert.equal(completed.nodeStates.analyze.status, "completed");
  assert.equal(
    completed.nodeStates.analyze.message,
    "Completed · 5/5 records processed",
  );
  assert.equal(completed.nodeStates.analyze.failedRecords, 1);
  assert.equal(completed.spentMicros, 0);
  await service.runnerEvent(
    1,
    hostId,
    runId,
    "run.completed",
    { executionId: "current" },
    "finish",
  );
  await send({ processed: 0, total: 5, message: "Late update" }, "late");
  assert.deepEqual((await read()).agentMessages, completed.agentMessages);
});

test("failed records stay visible after final progress and cannot support a bulk estimate", async () => {
  const f = await approvalFixture();
  const trial = await f.service.draftRun(1, f.actor, "trial", [f.asset.id]);
  await f.service.startRun(1, f.actor, trial.id);
  await f.service.runnerEvent(
    1,
    hostId,
    trial.id,
    "node.progress",
    { nodeId: "analyze", processed: 5, total: 5, failedRecords: 1 },
    "bad-row",
  );
  await f.service.runnerEvent(
    1,
    hostId,
    trial.id,
    "node.progress",
    { nodeId: "analyze", processed: 5, total: 5, complete: true },
    "final-progress",
  );
  await f.service.runnerEvent(
    1,
    hostId,
    trial.id,
    "run.completed",
    {},
    "finish",
  );
  const completed = (await f.store.transact(1, (tx) =>
    tx.get<YpWorkflowRun>("run", trial.id),
  ))!;
  assert.equal(completed.nodeStates.analyze.failedRecords, 1);
  await assert.rejects(
    f.service.draftRun(1, f.actor, "bulk", [f.asset.id]),
    /failed records/,
  );
});
test("multipart export review failures reach the host and block trial approval", async () => {
  const f = await approvalFixture();
  const graph = JSON.parse(f.files["graph.json"]) as YpWorkflowGraph;
  graph.nodes[0].id = "export";
  graph.nodes[0].entrypoint = "source/export.ts";
  f.files["graph.json"] = JSON.stringify(graph);
  f.files["source/export.ts"] = f.files["source/analysis.ts"];
  const trial = await f.service.draftRun(1, f.actor, "trial", [f.asset.id], 3);
  await f.service.startRun(1, f.actor, trial.id);
  const publish = await loadAgent("export");
  const failures: number[] = [];
  await publish(
    {
      nodeId: "export",
      mode: "trial",
      configuration: {},
      model: async () => assert.fail("Unexpected model call"),
      connector: async () => assert.fail("Unexpected connector write"),
      checkpoint: async () => {},
      restore: async () => undefined,
      cancelled: async () => false,
      artifact: async () => {},
      progress: async (processed, total, child, failedRecords) => {
        assert.equal(child, undefined);
        assert.ok(failedRecords !== undefined);
        failures.push(failedRecords);
        await f.service.runnerEvent(
          1,
          hostId,
          trial.id,
          "node.progress",
          {
            nodeId: "export",
            processed,
            total,
            failedRecords,
          },
          "export-" + processed,
        );
      },
    },
    ["pending", "unknown", "complete"].map((status, index) => ({
      id: String(index),
      status,
      name: "Job " + index,
      text: "x".repeat(550_000),
      jurisdiction: "Idaho",
      source: "fixture",
      errors: [],
      citations: [],
      analysis: {},
      ...(index === 1 ? {} : { rewrittenText: "Unreviewed" }),
    })),
  );
  assert.deepEqual(failures, [1, 1, 2]);
  await f.service.runnerEvent(
    1,
    hostId,
    trial.id,
    "node.progress",
    {
      nodeId: "export",
      processed: 3,
      total: 3,
      complete: true,
    },
    "export-complete",
  );
  await f.service.runnerEvent(
    1,
    hostId,
    trial.id,
    "run.completed",
    {},
    "finish",
  );
  const finished = await f.store.transact(1, (tx) =>
    tx.get<YpWorkflowRun>("run", trial.id),
  );
  assert.equal(finished!.nodeStates.export.failedRecords, 2);
  await assert.rejects(
    f.service.draftRun(1, f.actor, "bulk", [f.asset.id]),
    /failed records/,
  );
});

test("agent caps can only be raised explicitly within the run allowance when resuming", async () => {
  const { store, service } = await setup();
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    run.status = "paused";
    run.nodeCosts = {
      analyze: { spentMicros: 50_000, reservedMicros: 0, requests: 1 },
    };
    run.graph.nodes[0].budgetMicros = 60_000;
    await tx.put("run", runId, run);
  });
  const actor = { userId: 10, admin: false };
  for (const caps of [
    { analyze: 49_000 },
    { analyze: 6_000_000_000 },
    { unknown: 100_000 },
  ] as Record<string, number>[])
    await assert.rejects(
      service.controlRun(1, actor, runId, "resume", undefined, caps),
      /Agent allowance/,
    );
  await service.controlRun(1, actor, runId, "resume", undefined, {
    analyze: 100_000,
  });
  const resumed = (await store.transact(1, (tx) =>
    tx.get<YpWorkflowRun>("run", runId),
  ))!;
  assert.equal(resumed.nodeBudgets?.analyze, 100_000);
  assert.equal(
    resumed.graph.nodes[0].budgetMicros,
    60_000,
    "immutable graph is preserved",
  );
  assert.ok(
    (await store.events(1, 0)).some(
      (e) => e.type === "run.agent_allowances.approved",
    ),
  );
});
test("record cap increases require approval, cover parent spend, and preserve the frozen graph", async () => {
  const { store, service } = await setup();
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    run.status = "paused";
    run.graph.nodes[0].recordBudgetMicros = 60_000;
    await tx.put("run", runId, run);
    await tx.put("usage", "paid", {
      runId,
      nodeId: "analyze",
      recordId: "parent",
      status: "settled",
      actualMicros: 50_000,
      maximumMicros: 60_000,
    });
  });
  const actor = { userId: 10, admin: false };
  for (const cap of [49_000, 6_000_000_000])
    await assert.rejects(
      service.controlRun(1, actor, runId, "resume", undefined, undefined, {
        analyze: cap,
      }),
      /Record allowance/,
    );
  await service.controlRun(1, actor, runId, "resume", undefined, undefined, {
    analyze: 100_000,
  });
  const resumed = (await store.transact(1, (tx) =>
    tx.get<YpWorkflowRun>("run", runId),
  ))!;
  assert.equal(resumed.nodeRecordBudgets?.analyze, 100_000);
  assert.equal(resumed.graph.nodes[0].recordBudgetMicros, 60_000);
  assert.ok(
    (await store.events(1, 0)).some(
      (e) => e.type === "run.record_allowances.approved",
    ),
  );
});

test("a targeted trial cannot approve a broader set of agents", async () => {
  const f = await approvalFixture();
  const graph = JSON.parse(f.files["graph.json"]) as YpWorkflowGraph;
  graph.nodes.push({ ...graph.nodes[0], id: "later", label: "Later stage" });
  graph.edges.push({ id: "later-edge", source: "analyze", target: "later" });
  f.files["graph.json"] = JSON.stringify(graph);
  const trial = await f.service.draftRun(
    1,
    f.actor,
    "trial",
    [f.asset.id],
    3,
    "analyze",
  );
  assert.deepEqual(trial.nodeIds, ["analyze"]);
  assert.equal(trial.inputCount, 3);
  trial.status = "completed";
  await f.store.transact(1, (tx) => tx.put("run", trial.id, trial));
  await assert.rejects(
    f.service.draftRun(1, f.actor, "bulk", [f.asset.id]),
    /selected agents/,
  );
  const bulk = await f.service.draftRun(
    1,
    f.actor,
    "bulk",
    [f.asset.id],
    3,
    "analyze",
  );
  assert.equal(bulk.estimate?.trialRunId, trial.id);
});
test("restoring a frozen legacy view preserves the exact source and keeps subsequent edits strict", async () => {
  const f = await approvalFixture();
  const manifest = JSON.parse(f.files["manifest.json"]);
  f.files["manifest.json"] = JSON.stringify({
    ...manifest,
    id: "skills-first",
    version: "1.4.1",
    view: "table",
  });
  const hash = fingerprint(f.files);
  const revision = await f.store.transact(1, async (tx) => {
    await tx.put("source", hash, {
      hash,
      files: f.files,
      graph: tx.state.graph,
    });
    return tx.state.revision;
  });
  // A draft cannot self-declare compatibility simply by choosing an old version.
  await assert.rejects(f.service.packageSnapshot(1), /view/);
  const dispatch = f.service.broker.dispatchCommand;
  f.service.broker.dispatchCommand = async (command) => {
    const data = command.data as {
      approvedHash?: string;
      files?: Record<string, string>;
    };
    assert.equal(data.approvedHash, hash);
    if (command.messageType === "workflow.restore") {
      assert.equal(fingerprint(data.files), hash);
      return { data: { hash, backup: ".package-backup-fixture" } };
    }
    return dispatch(command);
  };
  await f.service.restoreRevision(1, f.actor, hash, revision);
  assert.equal((await f.service.packageSnapshot(1)).hash, hash);
  const snapshot = await f.service.snapshot(1, f.actor);
  assert.equal(snapshot.packageView, undefined);
  assert.equal(
    (await f.service.revision(1, hash)).files["manifest.json"],
    f.files["manifest.json"],
  );
  f.files["source/analysis.ts"] += "\n// edited";
  await assert.rejects(f.service.packageSnapshot(1), /view/);
  f.files["manifest.json"] = JSON.stringify(manifest);
  assert.notEqual((await f.service.packageSnapshot(1)).hash, hash);
});

test("revision restore checks operator, draft version and active work, preserving saved sources", async () => {
  const f = await approvalFixture();
  const original = await f.service.packageSnapshot(1);
  assert.equal(
    (await f.service.snapshot(1, f.actor)).assistantName,
    "Fixture Assistant",
  );
  f.files["source/analysis.ts"] += "\n// updated";
  f.files["manifest.json"] = JSON.stringify({
    ...JSON.parse(f.files["manifest.json"]),
    assistantName: "Evidence Guide",
  });
  const edited = await f.service.packageSnapshot(1);
  assert.equal(
    (await f.service.snapshot(1, f.actor)).assistantName,
    "Evidence Guide",
  );
  const history = await f.service.revisions(1);
  assert.equal(history.currentHash, edited.hash);
  assert.equal(history.revisions.length, 2);
  assert.deepEqual(
    (await f.service.revision(1, original.hash)).files,
    original.files,
  );
  const revision = await f.store.transact(1, async (tx) => tx.state.revision);
  await assert.rejects(
    f.service.restoreRevision(
      1,
      { userId: 11, admin: false },
      original.hash,
      revision,
    ),
    /operator/,
  );
  await assert.rejects(
    f.service.restoreRevision(1, f.actor, original.hash, revision - 1),
    /draft changed/,
  );
  await f.store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
  });
  await assert.rejects(
    f.service.restoreRevision(1, f.actor, original.hash, revision),
    /active run/,
  );
  await f.store.transact(1, async (tx) => {
    tx.state.activeRunId = null;
    tx.state.sessionId = runId;
    await tx.put("session", runId, {
      id: runId,
      active: true,
      status: "ready",
    });
  });
  await assert.rejects(
    f.service.restoreRevision(1, f.actor, original.hash, revision),
    /Codex turn/,
  );
  await f.store.transact(1, async (tx) => {
    tx.state.sessionId = null;
  });
  f.service.broker.dispatchCommand = async () => {
    throw new Error("offline");
  };
  await assert.rejects(
    f.service.restoreRevision(1, f.actor, original.hash, revision),
    /offline/,
  );
  assert.equal((await f.service.revisions(1)).currentHash, edited.hash);
  f.service.broker.dispatchCommand = async (command) => {
    assert.equal(command.messageType, "workflow.restore");
    return { data: { hash: original.hash, backup: ".package-backup-fixture" } };
  };
  await f.service.restoreRevision(1, f.actor, original.hash, revision);
  assert.equal(
    (await f.service.snapshot(1, f.actor)).assistantName,
    "Fixture Assistant",
  );
  assert.equal((await f.service.revisions(1)).currentHash, original.hash);
  assert.deepEqual(
    (await f.service.revision(1, edited.hash)).files,
    edited.files,
  );
  assert.equal(
    await f.store.transact(1, async (tx) => tx.state.revision),
    revision + 1,
  );
});
test("VM retention excludes active, paused, unsettled and recent runs", async () => {
  const pruned: string[][] = [];
  const { store, service } = await setup(async (command) => {
    if (command.messageType === "workflow.control")
      return { data: { runId, operation: "cancel", cancelConfirmed: true } };
    if (command.messageType === "workflow.prune") {
      pruned.push(command.data.runIds as string[]);
      return { data: { removed: (command.data.runIds as string[]).length } };
    }
    return {
      data: { availableBytes: 10 * 1024 ** 3, minimumFreeBytes: 1024 ** 3 },
    };
  });
  const old = new Date(Date.now() - 40 * 86400_000).toISOString();
  const eligible: string[] = [];
  await store.transact(1, async (tx) => {
    const base = (await tx.get<YpWorkflowRun>("run", runId))!;
    for (const status of [
      "completed",
      "cancelled",
      "paused",
      "running",
      "completed",
      "completed",
    ] as const) {
      const id = randomUUID();
      const run = { ...base, id, status, createdAt: old, completedAt: old };
      if (eligible.length < 2) eligible.push(id);
      else if (status === "completed") {
        if (!(await tx.get("test", "unsettled"))) {
          await tx.put("usage", id, { runId: id, status: "unknown" });
          await tx.put("test", "unsettled", true);
        } else run.completedAt = new Date().toISOString();
      }
      await tx.put("run", id, run);
    }
  });
  await store.transact(1, async (tx) => {
    const active = (await tx.get<YpWorkflowRun>("run", runId))!;
    active.createdAt = old;
    tx.state.activeRunId = runId;
    await tx.put("run", runId, active);
  });
  await service.controlRun(1, { userId: 10, admin: true }, runId, "cancel");
  const cancelled = (await store.transact(1, (tx) =>
    tx.get<YpWorkflowRun>("run", runId),
  ))!;
  assert.ok(
    Date.parse(cancelled.completedAt!) > Date.now() - 60_000,
    "retention starts when cancellation completes",
  );
  await assert.rejects(service.storage(1, { userId: 10, admin: false }, true));
  assert.equal(
    (await service.storage(1, { userId: 10, admin: true })).eligibleRuns,
    2,
  );
  assert.equal(pruned.length, 0);
  assert.equal(
    (await service.storage(1, { userId: 10, admin: true }, true)).removed,
    2,
  );
  assert.deepEqual(pruned[0].sort(), eligible.sort());
  assert.equal(
    (await service.storage(1, { userId: 10, admin: true })).eligibleRuns,
    0,
  );
  for (const id of eligible)
    assert.ok(
      await store.transact(1, (tx) => tx.get("run", id)),
      "audit records remain",
    );
});

test("an unacknowledged chat turn retains its active marker until it can be stopped", async () => {
  const { store, service } = await setup(async (command) => {
    if (command.messageType === "session.terminate") return {};
    throw new Error("acknowledgement lost");
  });
  await store.transact(1, async (tx) => {
    tx.state.sessionId = runId;
    await tx.put("session", runId, {
      id: runId,
      ownerId: 10,
      status: "ready",
      active: false,
      threadId: "fixture",
    });
  });
  await store.transact(1, async (tx) => {
    await tx.put("account", "10", { sealed: "encrypted-existing-credential" });
    await tx.put("thread", "10", { id: "fixture" });
  });
  await assert.rejects(
    service.chat(1, { userId: 10, admin: false }, "Review the sources", false),
    /acknowledgement lost/,
  );
  assert.equal(
    (
      await store.transact(1, (tx) =>
        tx.get<{ active: boolean }>("session", runId),
      )
    )?.active,
    true,
  );
  await service.sessionControl(
    1,
    { userId: 10, admin: false },
    "terminate",
    {},
  );
  assert.equal(await store.transact(1, async (tx) => tx.state.sessionId), null);
  assert.deepEqual(await store.transact(1, (tx) => tx.get("account", "10")), {
    sealed: "encrypted-existing-credential",
  });
  assert.deepEqual(await store.transact(1, (tx) => tx.get("thread", "10")), {
    id: "fixture",
  });
});
