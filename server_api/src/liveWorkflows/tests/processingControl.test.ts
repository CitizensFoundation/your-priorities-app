import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { skillsFirstPackage } from "../packages.js";
import { parseWorkflowArguments } from "../runner/cliArguments.js";
import { socketRequest } from "../runner/socketClient.js";
import {
  workflowCommandTimeoutMs,
  workflowGatewayTimeoutMs,
  workflowInputTimeoutMs,
  workflowPreparationTimeoutMs,
  workflowSocketTimeoutMs,
  workflowTrialGatewayTimeoutMs,
  workflowTrialSocketTimeoutMs,
} from "../runner/modelLimits.js";
import { WorkflowVmRuntime } from "../vm/workflowRuntime.js";
import { DurableOutbox } from "../vm/durableOutbox.js";
import { loadVmAgentConfig } from "../vm/config.js";
import type { CodexAdapter } from "../vm/codex/codexAdapter.js";
import { stopProcessingExecution } from "../vm/stopProcessingExecution.js";
import { hostId, run as fixtureRun } from "./memoryStore.js";
import { workflowFixture } from "./workflowFixture.js";
import type { WorkflowService } from "../workflowService.js";

async function commandCheck(service: WorkflowService, runId: string, body: unknown) {
  const { operation, attemptId } = body as {
    operation: Parameters<WorkflowService["isCurrentRunCommand"]>[2]; attemptId: string;
  };
  return { current: await service.isCurrentRunCommand(1, runId, operation, attemptId) };
}

async function processingFixture(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), "yp-launch-"));
  const runtime = new WorkflowVmRuntime(loadVmAgentConfig({
    YP_LIVE_WORKFLOW_API_BASE_URL: "http://localhost",
    YP_LIVE_WORKFLOW_VM_AGENT_TOKEN: "fixture-only",
    YP_LIVE_WORKFLOW_VM_WORKSPACE_ROOT: root,
    YP_LIVE_WORKFLOW_VM_AGENT_STATE_PATH: path.join(root, "state.json"),
    YP_LIVE_WORKFLOW_DOCKER_BIN: path.join(root, "no-docker"),
  }), {} as CodexAdapter);
  t.after(async () => {
    await runtime.close();
    await rm(root, { recursive: true, force: true });
  });
  const handlers = runtime.handlers();
  const workspaceId = randomUUID();
  const send = (operation: string, data: Record<string, unknown>, workspace = workspaceId) =>
    handlers.find((h) => h.path === `/commands/workflow.${operation}`)!.handle({
      commandId: randomUUID(),
      data: { groupId: 1, workspaceId: workspace, rootPath: path.join(root, workspace), ...data },
    }, { now: () => new Date() });
  const snapshot = await skillsFirstPackage();
  const run = {
    ...fixtureRun(), status: "queued", runtimeImage: `sha256:${"a".repeat(64)}`,
    graph: snapshot.graph, sourceHash: snapshot.hash,
  };
  const vm = runtime as unknown as {
    attach(): Promise<void>;
    recover(): Promise<void>;
    close(): Promise<void>;
    checkDisk(): Promise<void>;
    inputs(): Promise<unknown[]>;
    launch(): Promise<boolean>;
    processingIsolation(): string[];
    socket(file: string, handle: (route: string) => Promise<unknown>): Promise<{ close(): void }>;
    api(route: string, body: {
      type: string; key: string; data: Record<string, YpWorkflowJson>;
    }): Promise<unknown>;
    docker(args: string[]): Promise<string>;
    runs: Map<string, unknown>;
  };
  vm.checkDisk = async () => {};
  const start = (assets: YpWorkflowAsset[] = []) => send("run", { run, files: snapshot.files, assets });
  return { vm, run, workspaceId, root, start, send, snapshot };
}

test("Codex trial deadlines cover drafting, validation and launch on both sides of the CLI socket", async (t) => {
  const { vm, root } = await processingFixture(t);
  const file = path.join(root, "control.sock");
  const server = await vm.socket(file, (route) =>
    vm.api(`/vm/groups/1/codex${route}`, { type: route, key: "test", data: {} }),
  );
  t.after(() => { server.close(); });
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true }));
  const deadlines = t.mock.method(AbortSignal, "timeout");
  const sockets = t.mock.method(Socket.prototype, "setTimeout");
  for (const [command, gateway, socket] of [
    ["trial", workflowTrialGatewayTimeoutMs, workflowTrialSocketTimeoutMs],
    ["status", workflowGatewayTimeoutMs, workflowSocketTimeoutMs],
  ] as const) {
    if (command === "trial")
      assert.ok(gateway > 2 * workflowCommandTimeoutMs + workflowInputTimeoutMs + workflowPreparationTimeoutMs);
    assert.ok(socket > gateway);
    const { route, body } = parseWorkflowArguments([command]);
    assert.deepEqual(await socketRequest(file, route, body), { ok: true });
    assert.equal(deadlines.mock.calls.at(-1)?.arguments[0], gateway);
    assert.ok(sockets.mock.calls.some((call) => call.arguments[0] === socket));
    sockets.mock.resetCalls();
  }
});

for (const operation of ["pause", "cancel"] as const) {
  test(`a delayed initial launch after a confirmed ${operation} skips all input preparation`, async (t) => {
    const { vm, run, root, workspaceId, start, send } = await processingFixture(t);
    const preparationId = randomUUID();
    Object.assign(run, { preparationId });
    const { service, store } = await workflowFixture(({ data }) =>
      send("control", { runId: run.id, operation: data.operation, controlId: data.controlId }),
    );
    await store.transact(1, async (tx) => {
      tx.state.activeRunId = run.id;
      await tx.put("run", run.id, run);
    });
    vm.api = async (route, body) => {
      assert.ok(route.endsWith("/command-check"));
      assert.deepEqual(body, { operation: "prepare", attemptId: preparationId });
      return commandCheck(service, run.id, body);
    };
    vm.inputs = async () => assert.fail("obsolete launch attempted input preparation");
    vm.launch = async () => assert.fail("obsolete launch attempted container startup");
    await service.controlRun(1, { userId: 10, admin: false }, run.id, operation);
    assert.partialDeepStrictEqual(await start(), { data: { accepted: false, runId: run.id } });
    await assert.rejects(stat(path.join(root, ".processing", workspaceId, run.id)), { code: "ENOENT" });
  });
}

test("drafts and rebuilt runs parse with the pinned image after a tag change", async (t) => {
  const { vm, run, start, send } = await processingFixture(t);
  const current = `sha256:${"b".repeat(64)}`;
  const input = "title\nTechnician\n";
  const asset: YpWorkflowAsset = {
    id: randomUUID(), name: "jobs.csv", version: 1, source: "upload", contentType: "text/csv",
    bytes: Buffer.byteLength(input), checksum: createHash("sha256").update(input).digest("hex"),
    createdAt: new Date().toISOString(),
  };
  t.mock.method(globalThis, "fetch", async () => new Response(input));
  const images: string[] = [];
  let inspections = 0;
  let launches = 0;
  let unavailable = false;
  vm.launch = async () => { launches++; return true; };
  vm.docker = async (args) => {
    if (args[0] === "image") {
      inspections++;
      return current;
    }
    if (args[0] === "run") {
      assert.equal(args.at(-1), "/opt/yp-workflow/runner/parse.js");
      const image = args.at(-3)!;
      images.push(image);
      if (unavailable) throw new Error("Approved parser image unavailable");
      const output = args.find((arg) => arg.endsWith(",target=/output"))!;
      const directory = output.slice("type=bind,source=".length, -",target=/output".length);
      await writeFile(path.join(directory, "records.json"), JSON.stringify([{ image }]));
    }
    return "";
  };
  await send("inputs", { assets: [asset] });
  await send("inputs", { assets: [asset], runtimeImage: run.runtimeImage });
  await start([asset]);
  Object.assign(run, { preparationInterrupted: true, preparationId: randomUUID() });
  vm.api = async () => ({ current: true });
  await start([asset]);
  assert.deepEqual(images, [current, run.runtimeImage, run.runtimeImage, run.runtimeImage]);
  unavailable = true;
  await assert.rejects(start([asset]), /Approved parser image unavailable/);
  assert.equal(images.at(-1), run.runtimeImage);
  assert.equal(inspections, 1, "Only the independent preview resolves the current tag");
  assert.equal(launches, 2);
});

for (const operation of ["pause", "cancel"] as const) {
  test(`a queued ${operation} waits for input preparation and VM registration in its own workspace`, async (t) => {
    const { vm, run, workspaceId, start, send } = await processingFixture(t);
    // Hold the real run handler in input preparation. Substitute only the
    // container work so the fixture never invokes Docker.
    const preparing = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const order: string[] = [];
    vm.inputs = async () => {
      preparing.resolve();
      await release.promise;
      return [];
    };
    vm.launch = async () => {
      order.push("launch");
      vm.runs.set(run.id, {
        location: { workspaceId }, container: "fixture", done: Promise.resolve(),
      });
      return true;
    };
    vm.docker = async (args) => {
      assert.deepEqual(args, ["stop", "--time", "5", "fixture"]);
      vm.runs.delete(run.id);
      order.push("stop");
      return "";
    };
    const starting = start();
    await Promise.race([preparing.promise, starting]);
    const controlId = randomUUID();
    vm.api = async (route, body) => {
      assert.equal(route, `/vm/groups/1/runs/${run.id}/command-check`);
      assert.deepEqual(body, { operation, attemptId: controlId });
      return { current: true };
    };
    const stopping = send("control", { operation, runId: run.id, controlId })
      .then((response) => {
        assert.partialDeepStrictEqual(response, {
          data: {
            runId: run.id, operation,
            ...(operation === "pause" ? { pauseConfirmed: true } : { cancelConfirmed: true }),
          },
        });
        order.push("acknowledged");
      });
    // Another workspace can still issue controls while these inputs are blocked.
    await send("control", { operation: "pause", runId: randomUUID() }, randomUUID());
    release.resolve();
    await Promise.all([starting, stopping]);
    assert.deepEqual(order, ["launch", "stop", "acknowledged"]);
    assert.equal(vm.runs.size, 0);
  });
}

test("VM shutdown blocks a resume queued behind a slow stop and any new processing launches", async (t) => {
  const { vm, run, workspaceId, start, send } = await processingFixture(t);
  vm.inputs = async () => [];
  vm.launch = async () => false;
  await start(); // Prepare the resume checkpoint.
  const stopping = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let launches = 0;
  let stops = 0;
  vm.api = async () => ({ ok: true, current: true });
  vm.launch = async () => { launches++; return true; };
  vm.runs.set(run.id, {
    location: { workspaceId, groupId: 1 }, container: "fixture", done: Promise.resolve(),
    run, executionId: "old",
  });
  vm.docker = async () => {
    stops++;
    stopping.resolve();
    await release.promise;
    vm.runs.delete(run.id);
    return "";
  };
  const pause = send("control", { operation: "pause", runId: run.id, controlId: randomUUID() });
  await stopping.promise;
  const resume = assert.rejects(send("control", { operation: "resume", runId: run.id }), /shutting down/);
  const closing = vm.close();
  release.resolve();
  await Promise.all([pause, resume, closing]);
  await assert.rejects(start(), /shutting down/);
  assert.equal(stops, 1);
  assert.equal(launches, 0);
});

test("shutdown saves interrupted preparation and stops another workspace without waiting for inputs", async (t) => {
  const { vm, run, root, start } = await processingFixture(t);
  const preparing = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  vm.inputs = async () => {
    preparing.resolve();
    await release.promise;
    return [];
  };
  const active = { ...run, id: randomUUID() };
  vm.runs.set(active.id, {
    location: { workspaceId: randomUUID(), groupId: 2 }, container: "processing", directory: root,
    done: Promise.resolve(),
    run: active, executionId: "active",
  });
  const stops: string[][] = [];
  vm.docker = async (args) => {
    stops.push(args);
    vm.runs.delete(active.id);
    return "";
  };
  // Keep the API offline and inspect the actual durable receipts.
  vm.api = async () => { throw new Error("offline"); };
  const starting = assert.rejects(start(), /shutting down/);
  await preparing.promise;
  const closing = vm.close();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      closing,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("shutdown waited for an input")), 3000);
      }),
    ]);
    assert.deepEqual(stops, [["stop", "--time", "5", "processing"]]);
    const events: { runId: string; data: Record<string, unknown> }[] = [];
    const restored = new DurableOutbox(path.join(root, "workflow-outbox"), async (item) => {
      assert.equal(item.type, "run.recovered");
      events.push(item.data as typeof events[number]);
    });
    await restored.drain();
    assert.equal(events.length, 2);
    assert.deepEqual(events.find((e) => e.runId === active.id)?.data, {
      executionId: "active", pauseUnconfirmed: false,
    });
    assert.partialDeepStrictEqual(events.find((e) => e.runId === run.id)?.data, {
      preparationInterrupted: true, pauseUnconfirmed: false,
    });
  } finally {
    clearTimeout(timer);
    release.resolve();
    await Promise.all([starting, closing]);
  }
});

for (const failure of ["input failure", "shutdown while queued", "shutdown during rebuild"] as const) {
  test(`a queued rebuild has its own durable preparation receipt on ${failure}`, async (t) => {
    const { vm, root, run, snapshot, send } = await processingFixture(t);
    const initialId = randomUUID();
    const rebuildId = randomUUID();
    const initialStarted = Promise.withResolvers<void>();
    const releaseInitial = Promise.withResolvers<void>();
    const rebuildStarted = Promise.withResolvers<void>();
    const releaseRebuild = Promise.withResolvers<void>();
    let attempts = 0;
    vm.inputs = async () => {
      if (++attempts === 1) {
        initialStarted.resolve();
        await releaseInitial.promise;
        throw new Error("first attempt failed");
      }
      rebuildStarted.resolve();
      await releaseRebuild.promise;
      if (failure === "input failure") throw new Error("rebuild failed");
      return [];
    };
    vm.api = async (route) => {
      if (route.endsWith("/command-check")) return { current: true };
      throw new Error("offline");
    };
    const prepare = (preparationId: string) => send("run", {
      run: { ...run, preparationId, preparationInterrupted: preparationId === rebuildId },
      files: snapshot.files, assets: [],
    });
    const first = assert.rejects(prepare(initialId), /first attempt failed/);
    await initialStarted.promise;
    const second = assert.rejects(prepare(rebuildId),
      failure === "input failure" ? /rebuild failed/ : /shutting down/);
    if (failure === "shutdown while queued") await vm.close();
    releaseInitial.resolve();
    await first;
    if (failure === "shutdown during rebuild") {
      await rebuildStarted.promise;
      await vm.close();
    }
    releaseRebuild.resolve();
    await second;
    await vm.close();
    assert.equal(attempts, failure === "shutdown while queued" ? 1 : 2);
    const receipts: string[] = [];
    const restored = new DurableOutbox(path.join(root, "workflow-outbox"), async (item) => {
      assert.equal(item.type, "run.recovered");
      const receipt = item.data as { runId: string; data: { preparationId: string } };
      assert.equal(receipt.runId, run.id);
      assert.partialDeepStrictEqual(receipt.data, { preparationInterrupted: true, pauseUnconfirmed: false });
      receipts.push(receipt.data.preparationId);
    });
    await restored.drain();
    assert.deepEqual(receipts.sort(), [initialId, rebuildId].sort());
  });
}

test("shutdown aborts a reused snapshot download and reports incomplete preparation", async (t) => {
  const { vm, run, start } = await processingFixture(t);
  const origin = randomUUID();
  Object.assign(run, {
    reuse: { runId: origin, nodeIds: ["normalize"], fromNodeId: "analyze", historicalMicros: 0 },
    nodeFingerprints: { normalize: "frozen" },
    stageOutputs: {
      normalize: {
        originRunId: origin, fingerprint: "frozen", checksum: "a".repeat(64),
        assets: [{ id: randomUUID(), bytes: 50 }],
      },
    },
  });
  vm.inputs = async () => [];
  const downloading = Promise.withResolvers<AbortSignal>();
  t.mock.method(globalThis, "fetch", async (_url: string, options: { signal: AbortSignal }) => {
    downloading.resolve(options.signal);
    return new Promise<never>((_, reject) => {
      options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
    });
  });
  const recovered = Promise.withResolvers<Record<string, YpWorkflowJson>>();
  vm.api = async (_route, body) => {
    if (body.type === "run.recovered") recovered.resolve(body.data);
    return { ok: true };
  };
  const starting = assert.rejects(start(), /shutting down/);
  const signal = await downloading.promise;
  await vm.close();
  assert.ok(signal.aborted);
  await starting;
  assert.partialDeepStrictEqual(await recovered.promise, {
    preparationInterrupted: true, pauseUnconfirmed: false,
  });
});

test("shutdown during a launch acknowledgement records the accepted execution without spawning it", async (t) => {
  const { vm, run, start, root, workspaceId } = await processingFixture(t);
  vm.inputs = async () => [];
  let socketClosed = false;
  vm.socket = async () => ({ close() { socketClosed = true; } });
  const accepted = Promise.withResolvers<string>();
  const release = Promise.withResolvers<void>();
  const stopped = Promise.withResolvers<Record<string, YpWorkflowJson>>();
  vm.api = async (_route, body) => {
    if (body.type === "run.started") {
      accepted.resolve(String(body.data.executionId));
      await release.promise;
      return { launch: true };
    }
    if (body.type === "run.recovered") stopped.resolve(body.data);
    return { ok: true };
  };
  const starting = start();
  const executionId = await accepted.promise;
  await vm.close();
  release.resolve();
  const result = await starting;
  assert.partialDeepStrictEqual(result, { data: { accepted: false } });
  assert.deepEqual(await stopped.promise, { executionId, pauseUnconfirmed: false, launchFailed: true });
  assert.ok(socketClosed);
  assert.equal(vm.runs.size, 0);
  await assert.rejects(readFile(path.join(root, ".processing", workspaceId, run.id, "active.json")),
    { code: "ENOENT" });
});

async function recoveryFixture(t: TestContext) {
  const { vm, run, workspaceId, root, send } = await processingFixture(t);
  const { store, service } = await workflowFixture(({ data }) =>
    send("control", { operation: data.operation, runId: data.runId, controlId: data.controlId }),
  );
  const actor = { userId: 10, admin: false };
  const read = async () => (await service.snapshot(1, actor)).runs[0];
  const pause = () => service.controlRun(1, actor, run.id, "pause");
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = run.id;
    await tx.put("run", run.id, { ...fixtureRun(), executionId: "survivor" });
  });
  const directory = path.join(root, ".processing", workspaceId, run.id);
  const marker = path.join(directory, "active.json");
  await mkdir(directory, { recursive: true });
  await writeFile(marker, JSON.stringify({ executionId: "survivor" }));
  await mkdir(path.join(root, ".control"));
  await writeFile(path.join(root, ".control", `${workspaceId}.json`), JSON.stringify({
    groupId: 1, workspaceId, rootPath: path.join(root, workspaceId),
  }));
  vm.attach = async () => {};
  const recover = async () => {
    const recovered = Promise.withResolvers<Record<string, YpWorkflowJson>>();
    vm.api = async (route, body) => {
      if (route.endsWith("/command-check")) return commandCheck(service, run.id, body);
      await service.runnerEvent(1, hostId, run.id, body.type, body.data, body.key);
      recovered.resolve(body.data);
      return { ok: true };
    };
    await vm.recover();
    return recovered.promise;
  };
  return { vm, run, marker, read, pause, recover, store, service };
}

test("restart preserves a surviving container marker and keeps pause retryable while Docker is unavailable", async (t) => {
  const { vm, run, marker, read, pause, recover } = await recoveryFixture(t);
  const removals: string[][] = [];
  vm.docker = async (args) => {
    removals.push(args);
    if (removals.length <= 2) throw new Error("Docker unavailable");
    return "";
  };
  assert.deepEqual(await recover(), { executionId: "survivor", pauseUnconfirmed: true });
  assert.ok(await readFile(marker));
  assert.partialDeepStrictEqual(await read(), { status: "paused", pauseUnconfirmed: true });
  await assert.rejects(pause(), /Docker unavailable/);
  assert.equal((await read()).pauseUnconfirmed, true);
  assert.ok(await readFile(marker));
  await pause();
  assert.equal((await read()).pauseUnconfirmed, false);
  await assert.rejects(readFile(marker), { code: "ENOENT" });
  assert.deepEqual(removals, Array(3).fill(["rm", "-f", `yp-workflow-run-${run.id}`]));
});

test("a failed cleanup retried from the durable outbox cannot undo a confirmed stop", async (t) => {
  const { vm, run, marker, read, pause, recover, store, service } = await recoveryFixture(t);
  vm.docker = async () => { throw new Error("Docker unavailable"); };
  const attempted = Promise.withResolvers<void>();
  vm.api = async (route, body) => {
    if (route.endsWith("/command-check")) return commandCheck(service, run.id, body);
    attempted.resolve();
    throw new Error("API unavailable");
  };
  await vm.recover();
  await attempted.promise;
  assert.equal((await read()).status, "running");
  vm.docker = async () => "";
  await pause();
  await assert.rejects(readFile(marker), { code: "ENOENT" });
  // With the marker gone, only the previously queued event can be delivered.
  assert.deepEqual(await recover(), { executionId: "survivor", pauseUnconfirmed: true });
  assert.partialDeepStrictEqual(await read(), { status: "paused", pauseUnconfirmed: false });
  assert.ok(!(await store.events(1, 0)).some((e) => e.type === "run.recovered"));
});

test("a second restart confirms recovery of the same execution without resuming spending", async (t) => {
  const { vm, run, marker, read, recover, store } = await recoveryFixture(t);
  vm.docker = async () => { throw new Error("Docker unavailable"); };
  const failed = await recover();
  assert.partialDeepStrictEqual(await read(), { status: "paused", pauseUnconfirmed: true });
  vm.docker = async () => "";
  const succeeded = await recover();
  assert.partialDeepStrictEqual(await read(), { status: "paused", pauseUnconfirmed: false });
  assert.deepEqual(failed, { executionId: "survivor", pauseUnconfirmed: true });
  assert.deepEqual(succeeded, { executionId: "survivor", pauseUnconfirmed: false });
  await assert.rejects(readFile(marker), { code: "ENOENT" });
  assert.equal(await store.transact(1, async (tx) => tx.state.activeRunId), run.id);
});

test("VM shutdown identifies the live execution even when the frozen run predates it", async (t) => {
  const { vm, run, workspaceId, root } = await processingFixture(t);
  const marker = path.join(root, "active.json");
  await writeFile(marker, JSON.stringify({ executionId: "live" }));
  const stopped = Promise.withResolvers<Record<string, YpWorkflowJson>>();
  vm.api = async (_route, body) => {
    stopped.resolve(body.data);
    return { ok: true };
  };
  vm.runs.set(run.id, {
    location: { workspaceId, groupId: 1 }, container: "fixture", directory: root, done: Promise.resolve(),
    run: { ...run, executionId: "old" }, executionId: "live",
  });
  vm.docker = async () => { vm.runs.delete(run.id); return ""; };
  await vm.close();
  assert.deepEqual(await stopped.promise, { executionId: "live", pauseUnconfirmed: false });
  await assert.rejects(readFile(marker), { code: "ENOENT" });
});

test("shutdown reports an uncertain stop and retains the marker when Docker fails", async (t) => {
  const { vm, run, workspaceId, root } = await processingFixture(t);
  const directory = path.join(root, ".processing", workspaceId, run.id);
  await mkdir(directory, { recursive: true });
  const marker = path.join(directory, "active.json");
  await writeFile(marker, JSON.stringify({ executionId: "survivor" }));
  const stopped = Promise.withResolvers<Record<string, YpWorkflowJson>>();
  vm.api = async (_route, body) => {
    stopped.resolve(body.data);
    return { ok: true };
  };
  vm.runs.set(run.id, {
    location: { workspaceId, groupId: 1 }, container: "fixture", directory,
    done: Promise.resolve(), run, executionId: "survivor",
  });
  vm.docker = async () => { throw new Error("Docker unavailable"); };
  await vm.close();
  assert.deepEqual(await stopped.promise, { executionId: "survivor", pauseUnconfirmed: true });
  assert.ok(await readFile(marker));
  vm.runs.clear();
});

for (const outcome of ["removed", "absent", "unavailable"] as const) {
  test(`a failed Docker client exit requires container cleanup (${outcome})`, async (t) => {
    const { vm, run, root, workspaceId, start, send } = await processingFixture(t);
    Object.assign(run, { preparationId: randomUUID() });
    const actor = { userId: 10, admin: false };
    const marker = path.join(root, ".processing", workspaceId, run.id, "active.json");
    // Use a real child process as the Docker CLI. The daemon is simulated separately.
    await writeFile(path.join(root, "no-docker"), `#!${process.execPath}\n` +
      (outcome === "absent" ? "process.exit(125)" : "process.kill(process.pid, 'SIGKILL')"),
      { mode: 0o700 });
    const { store, service } = await workflowFixture(({ data }) =>
      send("control", { runId: data.runId, operation: data.operation, controlId: data.controlId }),
    );
    await store.transact(1, async (tx) => {
      tx.state.activeRunId = run.id;
      await tx.put("run", run.id, run);
    });
    const removals: string[][] = [];
    let offline = outcome === "unavailable";
    vm.inputs = async () => [];
    vm.socket = async () => ({ close() {} });
    vm.docker = async (args) => {
      removals.push(args);
      if (offline) throw new Error("Docker unavailable");
      if (outcome === "absent") throw new Error("No such container: fixture");
      return "";
    };
    const failed = Promise.withResolvers<Record<string, YpWorkflowJson>>();
    vm.api = async (route, body) => {
      if (route.endsWith("/command-check")) return commandCheck(service, run.id, body);
      const result = await service.runnerEvent(1, hostId, run.id, body.type, body.data, body.key);
      if (body.type === "run.failed") failed.resolve(body.data);
      return { ok: true, ...result };
    };
    await start();
    const running = vm.runs.get(run.id) as { done: Promise<void>; executionId: string };
    await running.done;
    const receipt = await failed.promise;
    assert.equal(receipt.executionId, running.executionId);
    assert.deepEqual(removals, [["rm", "-f", `yp-workflow-run-${run.id}`]]);
    assert.equal(receipt.pauseUnconfirmed, offline);
    const paused = (await service.snapshot(1, actor)).runs[0];
    assert.partialDeepStrictEqual(paused, { status: "paused", pauseUnconfirmed: offline });
    if (offline) {
      assert.deepEqual(JSON.parse(await readFile(marker, "utf8")), { executionId: running.executionId });
      await assert.rejects(service.controlRun(1, actor, run.id, "cancel"), /Docker unavailable/);
      assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, run.id);
      assert.ok(await readFile(marker));
      offline = false;
    }
    await service.controlRun(1, actor, run.id, "cancel");
    assert.equal((await service.snapshot(1, actor)).workspace.activeRunId, null);
    await assert.rejects(readFile(marker), { code: "ENOENT" });
    assert.equal(removals.length, outcome === "unavailable" ? 3 : 1);
  });
}

test("a Docker client exit during an unsuccessful stop leaves the marker for a pause retry", async (t) => {
  const { vm, run, workspaceId, root, start, send } = await processingFixture(t);
  Object.assign(run, { preparationId: randomUUID() });
  const marker = path.join(root, ".processing", workspaceId, run.id, "active.json");
  await writeFile(path.join(root, "no-docker"), `#!${process.execPath}\nsetTimeout(() => {}, 5000)`,
    { mode: 0o700 });
  vm.inputs = async () => [];
  vm.socket = async () => ({ close() {} });
  vm.api = async () => ({ launch: true, current: true });
  await start();
  const running = vm.runs.get(run.id) as { done: Promise<void>; child: import("node:child_process").ChildProcess };
  const pause = () => send("control", { operation: "pause", runId: run.id, controlId: randomUUID() });
  vm.docker = async (args) => {
    assert.equal(args[0], "stop");
    running.child.kill("SIGKILL");
    await running.done;
    throw new Error("lost Docker connection");
  };
  await assert.rejects(pause(), /lost Docker connection/);
  assert.ok(await readFile(marker));
  vm.docker = async (args) => {
    assert.deepEqual(args, ["rm", "-f", `yp-workflow-run-${run.id}`]);
    return "";
  };
  assert.partialDeepStrictEqual(await pause(), { data: { pauseConfirmed: true } });
  await assert.rejects(readFile(marker), { code: "ENOENT" });
});

for (const [delayedControl, live] of [
  ["resume", true], ["resume", false], ["pause", true], ["pause", false],
] as const) {
  test(`a superseded ${delayedControl} cannot stop a newer ${live ? "live" : "recorded"} execution`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { vm, run, workspaceId, root, start, send } = await processingFixture(t);
    const marker = path.join(root, ".processing", workspaceId, run.id, "active.json");
    const actor = { userId: 10, admin: false };
    const delayed = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let stale: string | undefined;
    const { store, service } = await workflowFixture(async ({ data }) => {
      if (data.operation === delayedControl && !stale) {
        stale = String(delayedControl === "pause" ? data.controlId : data.preparationId);
        delayed.resolve();
        await release.promise;
      }
      return send("control", {
        runId: run.id, operation: data.operation, preparationId: data.preparationId, controlId: data.controlId,
      });
    });
    vm.inputs = async () => [];
    vm.launch = async () => false;
    await start();
    await store.transact(1, async (tx) => {
      tx.state.activeRunId = run.id;
      await tx.put("run", run.id, {
        ...run, status: delayedControl === "pause" ? "running" : "paused", executionId: "previous",
      });
    });
    const current = {
      executionId: randomUUID(), location: { workspaceId },
      container: "replacement", done: Promise.resolve(), stopped: false,
    };
    let launches = 0;
    vm.launch = async () => {
      if (++launches !== 1) return false;
      const pending = await store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", run.id));
      assert.notEqual(pending!.preparationId, stale);
      const decision = await service.runnerEvent(1, hostId, run.id, "run.started", {
        executionId: current.executionId, preparationId: pending!.preparationId!,
      }, "replacement-start");
      assert.equal(decision?.launch, true);
      await writeFile(marker, JSON.stringify({ executionId: current.executionId }));
      if (live) vm.runs.set(run.id, current);
      return true;
    };
    const docker: string[][] = [];
    vm.docker = async (args) => { docker.push(args); return ""; };
    vm.api = async (route, body) => {
      assert.equal(route, `/vm/groups/1/runs/${run.id}/command-check`);
      assert.deepEqual(body, { operation: delayedControl, attemptId: stale });
      return commandCheck(service, run.id, body);
    };
    const control = (operation: "resume" | "pause") => service.controlRun(1, actor, run.id, operation);
    const first = control(delayedControl);
    try {
      await delayed.promise;
      if (delayedControl === "pause") t.mock.timers.tick(300_001);
      else await control("pause");
      await control("resume");
      release.resolve();
      if (delayedControl === "pause") await first;
      else await assert.rejects(first, { code: "resume_declined" });
      assert.deepEqual(docker, []);
      assert.equal(launches, 1);
      assert.equal(current.stopped, false);
      assert.equal(vm.runs.has(run.id), live);
      assert.equal(JSON.parse(await readFile(marker, "utf8")).executionId, current.executionId);
      assert.partialDeepStrictEqual((await service.snapshot(1, actor)).runs[0], {
        status: "running", executionId: current.executionId,
      });
    } finally {
      release.resolve();
      vm.runs.delete(run.id);
    }
  });
}

test("a superseded rebuild cannot rewrite a newer paused checkpoint", async (t) => {
  const { vm, run, workspaceId, root, snapshot, send } = await processingFixture(t);
  const actor = { userId: 10, admin: false };
  const delayed = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let stale: string | undefined;
  const { store, service } = await workflowFixture(async ({ messageType, data }) => {
    if (messageType === "workflow.control")
      return send("control", { runId: data.runId, operation: data.operation, controlId: data.controlId });
    assert.equal(messageType, "workflow.run");
    const attempt = data.run as YpWorkflowRun;
    if (!stale) {
      stale = attempt.preparationId;
      delayed.resolve();
      await release.promise;
    }
    return send("run", { run: attempt, files: data.files, assets: data.assets });
  });
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = run.id;
    await tx.put("run", run.id, {
      ...run, status: "paused", preparationInterrupted: true, pauseUnconfirmed: false,
    });
    await tx.put("source", snapshot.hash, snapshot);
    await tx.put("run-inputs", run.id, []);
  });
  const checks: string[] = [];
  vm.api = async (route, body) => {
    assert.equal(route, `/vm/groups/1/runs/${run.id}/command-check`);
    const { operation, attemptId } = body as unknown as { operation: "prepare"; attemptId: string };
    assert.equal(operation, "prepare");
    checks.push(attemptId);
    return { current: await service.isCurrentRunCommand(1, run.id, operation, attemptId) };
  };
  let reads = 0;
  vm.inputs = async () => [{ version: ++reads }];
  vm.launch = async () => {
    const decision = await service.runnerEvent(1, hostId, run.id, "run.started", {
      executionId: "replacement", preparationId: checks.at(-1)!,
    }, randomUUID());
    return !!decision?.launch;
  };
  const control = (op: "resume" | "pause") => service.controlRun(1, actor, run.id, op);
  const superseded = control("resume");
  await delayed.promise;
  await control("pause");
  await control("resume");
  await control("pause");
  const directory = path.join(root, ".processing", workspaceId, run.id);
  const instructions = path.join(directory, "package/AGENTS.md");
  await writeFile(instructions, "Newer checkpoint");
  const checkpoint = await readFile(path.join(directory, "data/run.json"), "utf8");
  release.resolve();
  await assert.rejects(superseded, { code: "resume_declined" });
  assert.equal(reads, 1);
  assert.equal(await readFile(instructions, "utf8"), "Newer checkpoint");
  assert.equal(await readFile(path.join(directory, "data/run.json"), "utf8"), checkpoint);
  assert.deepEqual(JSON.parse(await readFile(path.join(directory, "data/inputs.json"), "utf8")), [{ version: 1 }]);
  assert.deepEqual(checks, [JSON.parse(checkpoint).preparationId, stale]);
  assert.partialDeepStrictEqual((await service.snapshot(1, actor)).runs[0], {
    status: "paused", pauseUnconfirmed: false, executionId: "replacement",
  });
});

test("a legacy API launch acknowledgement cannot override a stop during preparation", async (t) => {
  const { vm, run, workspaceId, root, start } = await processingFixture(t);
  vm.inputs = async () => [];
  vm.socket = async () => ({ close() {} });
  vm.api = async (route) => {
    if (route.endsWith("/events")) return { ok: true };
    assert.equal(route, `/vm/groups/1/runs/${run.id}/status`);
    return { status: "paused" };
  };
  assert.partialDeepStrictEqual(await start(), { data: { accepted: false } });
  assert.equal(vm.runs.size, 0);
  await assert.rejects(stat(path.join(root, ".processing", workspaceId, run.id, "active.json")), { code: "ENOENT" });
});

for (const operation of ["pause", "cancel"] as const) {
  test(`a legacy API can ${operation} its live execution during a VM-first upgrade`, async (t) => {
    const { vm, run, workspaceId, root, start, send } = await processingFixture(t);
    const marker = path.join(root, ".processing", workspaceId, run.id, "active.json");
    await writeFile(path.join(root, "no-docker"), `#!${process.execPath}\nsetTimeout(() => {}, 10000)`,
      { mode: 0o700 });
    vm.inputs = async () => [];
    vm.socket = async () => ({ close() {} });
    let status = "running";
    vm.api = async (route) => {
      if (route.endsWith("/events")) return { ok: true };
      assert.equal(route, `/vm/groups/1/runs/${run.id}/status`);
      return { status };
    };
    type Child = { child: import("node:child_process").ChildProcess; done: Promise<void> };
    let stops = 0;
    vm.docker = async (args) => {
      assert.deepEqual(args, ["stop", "--time", "5", `yp-workflow-run-${run.id}`]);
      stops++;
      (vm.runs.get(run.id) as Child).child.kill("SIGTERM");
      return "";
    };
    const control = (operation: string) => send("control", { runId: run.id, operation });
    await start();
    const current = vm.runs.get(run.id) as Child;
    assert.ok(current);
    // A stale stop or an unidentifiable replacement must not kill a live container.
    await assert.rejects(control(operation), /Cannot verify/);
    await assert.rejects(control("resume"), /Cannot verify/);
    assert.equal(stops, 0);
    status = operation === "pause" ? "paused" : "cancelled";
    assert.partialDeepStrictEqual(await control(operation), {
      data: { [operation === "pause" ? "pauseConfirmed" : "cancelConfirmed"]: true },
    });
    await current.done;
    assert.equal(stops, 1);
    assert.equal(vm.runs.size, 0);
    await assert.rejects(stat(marker), { code: "ENOENT" });
    if (operation === "pause") {
      status = "running";
      assert.partialDeepStrictEqual(await control("resume"), { data: { accepted: true } });
      status = "cancelled";
      await control("cancel");
      assert.equal(stops, 2);
    }
  });
}

test("a recorded legacy stop must belong to the current group and agree with the API", async (t) => {
  const { vm, run, root, workspaceId, send } = await processingFixture(t);
  const directory = path.join(root, ".processing", workspaceId, run.id);
  const marker = path.join(directory, "active.json");
  await mkdir(directory, { recursive: true });
  const executionId = randomUUID();
  const save = (legacyGroupId: number) => writeFile(marker, JSON.stringify({ executionId, legacyGroupId }));
  const pause = () => send("control", { operation: "pause", runId: run.id });
  let removals = 0;
  vm.docker = async () => { removals++; return ""; };
  vm.api = async () => ({ status: "paused" });
  await save(2);
  await assert.rejects(pause(), /Cannot verify/);
  await save(1);
  vm.api = async () => { throw new Error("API unavailable"); };
  await assert.rejects(pause(), /API unavailable/);
  vm.api = async () => ({ status: "running" });
  await assert.rejects(pause(), /Cannot verify/);
  assert.equal(removals, 0);
  vm.api = async () => ({ status: "paused" });
  await pause();
  assert.equal(removals, 1);
  await assert.rejects(stat(marker), { code: "ENOENT" });
});

test("a resume without authoritative ownership leaves the execution and its marker intact", async (t) => {
  const { vm, run, workspaceId, root, send } = await processingFixture(t);
  const directory = path.join(root, ".processing", workspaceId, run.id);
  const marker = path.join(directory, "active.json");
  await mkdir(directory, { recursive: true });
  const active = { executionId: "survivor" };
  await writeFile(marker, JSON.stringify(active));
  const resume = (preparationId?: string) =>
    send("control", { runId: run.id, operation: "resume", preparationId });
  const calls: string[][] = [];
  vm.docker = async (args) => { calls.push(args); return ""; };
  await assert.rejects(resume(), /Cannot verify this resume/);
  vm.api = async () => { throw new Error("API unavailable"); };
  await assert.rejects(resume(randomUUID()), /API unavailable/);
  vm.api = async () => ({ current: "true" });
  await assert.rejects(resume(randomUUID()), /boolean/);
  assert.deepEqual(calls, []);
  assert.deepEqual(JSON.parse(await readFile(marker, "utf8")), active);
  await assert.rejects(send("control", { runId: run.id, operation: "pause" }), /Cannot verify this pause/);
  vm.api = async () => ({ current: true });
  await send("control", { runId: run.id, operation: "pause", controlId: randomUUID() });
  assert.deepEqual(calls, [["rm", "-f", `yp-workflow-run-${run.id}`]]);
});

test("unresolved container cleanup blocks resume and cancellation until Docker confirms absence", async (t) => {
  const { vm, run, workspaceId, root, send } = await processingFixture(t);
  const directory = path.join(root, ".processing", workspaceId, run.id);
  const marker = path.join(directory, "active.json");
  await mkdir(directory, { recursive: true });
  await writeFile(marker, JSON.stringify({ executionId: "survivor" }));
  const preparationId = randomUUID();
  vm.api = async (route, body) => {
    assert.equal(route, `/vm/groups/1/runs/${run.id}/command-check`);
    assert.partialDeepStrictEqual(body, { attemptId: preparationId });
    return { current: true };
  };
  vm.docker = async () => { throw new Error("Docker unavailable"); };
  for (const operation of ["resume", "cancel"]) {
    await assert.rejects(send("control", { runId: run.id, operation, preparationId, controlId: preparationId }), /Docker unavailable/);
    assert.ok(await readFile(marker));
  }
  vm.docker = async () => {
    throw new Error(`Error response from daemon: No such container: yp-workflow-run-${run.id}`);
  };
  assert.partialDeepStrictEqual(await send("control", { runId: run.id, operation: "pause", controlId: preparationId }), {
    data: { pauseConfirmed: true },
  });
  await assert.rejects(readFile(marker), { code: "ENOENT" });
});

test("the VM keeps prepared inputs without launching when the API declines a late start", async (t) => {
  const { vm, run, workspaceId, root, start } = await processingFixture(t);
  const directory = path.join(root, ".processing", workspaceId, run.id);
  let closed = false;
  vm.inputs = async () => [{ id: "saved" }];
  vm.socket = async () => ({ close() { closed = true; } });
  vm.api = async (route, body) => {
    assert.equal(route, `/vm/groups/1/runs/${run.id}/events`);
    assert.equal(body.type, "run.started");
    return { ok: true, launch: false };
  };
  const result = await start() as { data: { accepted: boolean } };
  assert.equal(result.data.accepted, false);
  assert.equal(closed, true);
  assert.equal(vm.runs.size, 0);
  await assert.rejects(readFile(path.join(directory, "active.json")), { code: "ENOENT" });
  assert.deepEqual(JSON.parse(await readFile(path.join(directory, "data/inputs.json"), "utf8")), [
    { id: "saved" },
  ]);
});

for (const failure of ["lost request", "lost reply", "missing decision", "marker write", "spawn"] as const) {
  test(`a launch failure (${failure}) survives an offline API and resumes the prepared checkpoint`, async (t) => {
    const { vm, run, workspaceId, root, start, send } = await processingFixture(t);
    const actor = { userId: 10, admin: false };
    const preparationId = randomUUID();
    Object.assign(run, { preparationId });
    const directory = path.join(root, ".processing", workspaceId, run.id);
    const marker = path.join(directory, "active.json");
    const { store, service } = await workflowFixture(({ messageType, data }) => {
      assert.equal(messageType, "workflow.control");
      assert.equal(data.operation, "resume");
      assert.notEqual(data.preparationId, preparationId);
      return send("control", { runId: run.id, operation: data.operation, preparationId: data.preparationId });
    });
    await store.transact(1, async (tx) => {
      tx.state.activeRunId = run.id;
      await tx.put("run", run.id, run);
    });
    const read = async () => (await service.snapshot(1, actor)).runs[0];
    let closed = false;
    let executionId: string | undefined;
    vm.inputs = async () => [{ id: "saved" }];
    vm.socket = async () => ({ close() { closed = true; } });
    // Invalid arguments fail synchronously in Node before creating a child.
    if (failure === "spawn") vm.processingIsolation = () => ["\0"];
    vm.api = async (route, body) => {
      if (route.endsWith("/command-check")) return commandCheck(service, run.id, body);
      if (body.type !== "run.started") throw new Error("offline");
      executionId = String(body.data.executionId);
      if (failure === "lost request") throw new Error("offline");
      const decision = await service.runnerEvent(1, hostId, run.id, body.type, body.data, body.key);
      if (failure === "lost reply") throw new Error("offline");
      // A rolled-back API can record the execution but omit launch authorization.
      if (failure === "missing decision") return { ok: true };
      if (failure === "marker write") await mkdir(marker);
      return decision;
    };
    await assert.rejects(start(), failure === "marker write" ? /EISDIR/ :
      failure === "missing decision" ? /launch decision/ :
      failure === "spawn" ? { code: "ERR_INVALID_ARG_VALUE" } : /offline/);
    assert.equal(closed, true);
    assert.equal(vm.runs.size, 0);
    assert.equal((await read()).status, failure === "lost request" ? "queued" : "running");
    if (failure === "marker write") await rm(marker, { recursive: true });
    await assert.rejects(readFile(marker), { code: "ENOENT" });
    assert.deepEqual(JSON.parse(await readFile(path.join(directory, "data/inputs.json"), "utf8")), [
      { id: "saved" },
    ]);

    const receipts: Parameters<typeof vm.api>[1][] = [];
    const restored = new DurableOutbox(path.join(root, "workflow-outbox"), async (item) => {
      assert.equal(item.type, "run.recovered");
      receipts.push(item.data as Parameters<typeof vm.api>[1]);
    });
    await restored.drain();
    assert.equal(receipts.length, 1);
    const { type, data, key } = receipts[0];
    assert.ok(executionId);
    assert.deepEqual(data, { executionId, preparationId, launchFailed: true, pauseUnconfirmed: false });
    await service.runnerEvent(1, hostId, run.id, type, data, key);
    const paused = await read();
    assert.partialDeepStrictEqual(paused, { status: "paused", pauseUnconfirmed: false });
    assert.equal(paused.preparationInterrupted, undefined);
    assert.equal(paused.preparationId, undefined);
    vm.launch = async () => {
      // A delayed copy from the prior attempt cannot pause this resume.
      await service.runnerEvent(1, hostId, run.id, type, data, "late-copy");
      const decision = await service.runnerEvent(
        1, hostId, run.id, "run.started", { executionId: "retry" }, "retry-start",
      );
      return decision?.launch === true;
    };
    await service.controlRun(1, actor, run.id, "resume");
    assert.partialDeepStrictEqual(await read(), { status: "running", executionId: "retry" });
  });
}

test("a lost checkpoint resume request is recovered only for its own launch attempt", async (t) => {
  const { vm, run, start, send } = await processingFixture(t);
  const actor = { userId: 10, admin: false };
  const original = randomUUID();
  Object.assign(run, { preparationId: original });
  vm.inputs = async () => [];
  vm.socket = async () => ({ close() {} });
  vm.api = async () => ({ current: true, launch: false });
  await start();
  const { store, service } = await workflowFixture(({ data }) =>
    send("control", { operation: data.operation, runId: data.runId, preparationId: data.preparationId }),
  );
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = run.id;
    await tx.put("run", run.id, { ...run, status: "paused", executionId: "previous" });
  });
  const recovered = Promise.withResolvers<Parameters<typeof vm.api>[1]>();
  vm.api = async (_route, body) => {
    if (body.type === "run.started") throw new Error("lost request");
    recovered.resolve(body);
    return { ok: true };
  };
  await assert.rejects(service.controlRun(1, actor, run.id, "resume"), /lost request/);
  const { type, data, key } = await recovered.promise;
  const read = async () => (await service.snapshot(1, actor)).runs[0];
  assert.equal(type, "run.recovered");
  assert.ok(data.preparationId);
  assert.notEqual(data.preparationId, original);
  assert.equal((await read()).preparationId, data.preparationId);
  await service.runnerEvent(1, hostId, run.id, type, { ...data, preparationId: original }, "stale");
  assert.equal((await read()).pauseUnconfirmed, true);
  await service.runnerEvent(1, hostId, run.id, type, data, key);
  const paused = await read();
  assert.partialDeepStrictEqual(paused, { status: "paused", pauseUnconfirmed: false });
  assert.equal(paused.pendingResumeExecutionId, undefined);
  assert.equal(paused.preparationId, undefined);
});

test("a resume refused before Docker cleanup cannot release the workspace on cancellation", async (t) => {
  const { vm, run, root, workspaceId, send } = await processingFixture(t);
  const actor = { userId: 10, admin: false };
  const directory = path.join(root, ".processing", workspaceId, run.id);
  const marker = path.join(directory, "active.json");
  await mkdir(directory, { recursive: true });
  await writeFile(marker, JSON.stringify({ executionId: "previous" }));
  const { store, service } = await workflowFixture(async ({ data }) => {
    if (data.operation === "resume") {
      // The Docker client exited, but the VM could not verify container removal.
      await service.runnerEvent(1, hostId, run.id, "run.failed", {
        executionId: "previous", pauseUnconfirmed: true, error: "Docker unavailable",
      }, "client-exit");
    }
    return send("control", {
      runId: run.id, operation: data.operation, preparationId: data.preparationId, controlId: data.controlId,
    });
  });
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = run.id;
    await tx.put("run", run.id, { ...run, status: "paused", executionId: "previous", pauseUnconfirmed: true });
  });
  vm.api = async (route, body) => {
    assert.ok(route.endsWith("/command-check"));
    return commandCheck(service, run.id, body);
  };
  let removals = 0;
  vm.docker = async (args) => {
    assert.deepEqual(args, ["rm", "-f", `yp-workflow-run-${run.id}`]);
    if (++removals === 1) throw new Error("Docker unavailable");
    return "";
  };
  const control = (operation: "resume" | "cancel") => service.controlRun(1, actor, run.id, operation);
  await assert.rejects(control("resume"), { code: "resume_declined" });
  assert.equal(removals, 0);
  const snapshot = () => service.snapshot(1, actor);
  assert.partialDeepStrictEqual((await snapshot()).runs[0], {
    status: "paused", pauseUnconfirmed: true, executionId: "previous", error: "Docker unavailable",
  });
  await assert.rejects(control("cancel"), /Docker unavailable/);
  assert.equal((await snapshot()).workspace.activeRunId, run.id);
  assert.ok(await readFile(marker));
  await control("cancel");
  assert.equal(removals, 2);
  assert.equal((await snapshot()).workspace.activeRunId, null);
  await assert.rejects(stat(marker), { code: "ENOENT" });
});

test("a delayed exit before resume reaches run.started declines the launch and preserves the checkpoint", async (t) => {
  const { vm, run, start, send, workspaceId, root } = await processingFixture(t);
  const actor = { userId: 10, admin: false };
  const { store, service } = await workflowFixture(async ({ messageType, data }) => {
    assert.equal(messageType, "workflow.control");
    return send("control", { operation: data.operation, runId: data.runId });
  });
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = run.id;
    await tx.put("run", run.id, { ...run, status: "paused", executionId: "previous" });
  });
  // Prepare a resumable directory without running Docker.
  vm.inputs = async () => [{ id: "saved" }];
  vm.socket = async () => ({ close() {} });
  vm.api = async () => ({ ok: true, launch: false });
  await start();
  vm.api = async (_route, body) => {
    assert.equal(body.type, "run.started");
    await service.runnerEvent(1, hostId, run.id, "run.failed", {
      executionId: "previous", error: "Previous execution failed",
    }, "previous-exit");
    assert.equal((await service.snapshot(1, actor)).runs[0].pauseUnconfirmed, true);
    const decision = await service.runnerEvent(1, hostId, run.id, body.type, body.data, body.key);
    assert.equal(decision?.launch, false);
    return { ok: true, ...decision };
  };
  const resume = () => service.controlRun(1, actor, run.id, "resume");
  await assert.rejects(resume(), { statusCode: 409, code: "resume_declined" });
  const snapshot = await service.snapshot(1, actor);
  assert.equal(snapshot.workspace.activeRunId, run.id);
  assert.partialDeepStrictEqual(snapshot.runs[0], {
    status: "paused", pauseUnconfirmed: false, executionId: "previous",
    error: "Previous execution failed",
  });
  assert.equal(vm.runs.size, 0);
  const directory = path.join(root, ".processing", workspaceId, run.id);
  await assert.rejects(readFile(path.join(directory, "active.json")), { code: "ENOENT" });
  const events = await store.events(1, 0);
  assert.ok(events.some((event) => event.type === "run.resume.declined"));
  assert.ok(!events.some((event) => event.type === "run.control.uncertain"));
  // A subsequent explicit resume must still be possible on this same run.
  vm.launch = async () => {
    const retry = await service.runnerEvent(
      1, hostId, run.id, "run.started", { executionId: "retry" }, "retry-start",
    );
    return retry?.launch === true;
  };
  await resume();
  assert.partialDeepStrictEqual((await service.snapshot(1, actor)).runs[0], {
    id: run.id, status: "running", executionId: "retry",
  });
});

for (const delayed of [false, true]) {
  test(`failed preparation with a queued pause rebuilds on resume with ${delayed ? "delayed" : "immediate"} recovery`, async (t) => {
    const { vm, run, workspaceId, root, start, send, snapshot } = await processingFixture(t);
    const actor = { userId: 10, admin: false };
    const preparing = Promise.withResolvers<void>();
    const fail = Promise.withResolvers<void>();
    const report = Promise.withResolvers<Parameters<typeof vm.api>[1]>();
    const preparationId = randomUUID();
    Object.assign(run, { preparationId });
    const { service, store } = await workflowFixture(({ messageType, data }) => {
      if (messageType === "workflow.control") {
        assert.equal(data.operation, "pause");
        const stop = send("control", { runId: run.id, operation: data.operation, controlId: data.controlId });
        fail.resolve();
        return stop;
      }
      assert.equal(messageType, "workflow.run");
      assert.notEqual((data.run as YpWorkflowRun).preparationId, preparationId);
      assert.deepEqual(data.files, snapshot.files);
      return send("run", { run: data.run, files: data.files, assets: data.assets });
    });
    await store.transact(1, async (tx) => {
      tx.state.activeRunId = run.id;
      await tx.put("run", run.id, run);
      await tx.put("source", snapshot.hash, snapshot);
      await tx.put("run-inputs", run.id, []);
    });
    vm.api = async (route, body) => {
      if (route.endsWith("/command-check")) return commandCheck(service, run.id, body);
      report.resolve(body);
      return { ok: true };
    };
    vm.inputs = async () => {
      preparing.resolve();
      await fail.promise;
      throw new Error("fixture input failure");
    };
    const starting = assert.rejects(start(), /fixture input failure/);
    await preparing.promise;
    await Promise.all([starting, service.controlRun(1, actor, run.id, "pause")]);
    assert.equal(vm.runs.size, 0);
    const data = path.join(root, ".processing", workspaceId, run.id, "data");
    await assert.rejects(readFile(path.join(data, "run.json")), { code: "ENOENT" });
    const recovery = await report.promise;
    assert.equal(recovery.type, "run.recovered");
    assert.partialDeepStrictEqual(recovery.data, {
      preparationId, preparationInterrupted: true, pauseUnconfirmed: false,
    });
    const deliver = () =>
      service.runnerEvent(1, hostId, run.id, recovery.type, recovery.data, recovery.key);
    if (!delayed) await deliver();
    const read = async () => (await service.snapshot(1, actor)).runs[0];
    assert.partialDeepStrictEqual(await read(), {
      status: "paused", pauseUnconfirmed: false, preparationInterrupted: true,
    });
    vm.inputs = async () => {
      if (delayed) await deliver();
      return [{ id: "rebuilt" }];
    };
    vm.launch = async () => {
      const decision = await service.runnerEvent(
        1, hostId, run.id, "run.started", { executionId: "retry" }, "retry-start",
      );
      return decision?.launch === true;
    };
    await service.controlRun(1, actor, run.id, "resume");
    const resumed = await read();
    assert.partialDeepStrictEqual(resumed, { status: "running", executionId: "retry" });
    assert.equal(resumed.preparationInterrupted, undefined);
    assert.equal(resumed.preparationId, undefined);
    assert.deepEqual(JSON.parse(await readFile(path.join(data, "inputs.json"), "utf8")), [{ id: "rebuilt" }]);
  });
}

test("resume waits for the old execution receipt even when Docker has already removed its container", async () => {
  let finish!: () => void,
    ready = false;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const stopped = stopProcessingExecution(async () => {
    throw new Error("Error response from daemon: No such container: fixture");
  }, done).then(() => {
    ready = true;
  });
  await setImmediate();
  assert.equal(
    ready,
    false,
    "Resume must not race the old active.json cleanup",
  );
  finish();
  await stopped;
  assert.equal(ready, true);
});

test("a genuine Docker stop failure is not treated as successful shutdown", async () => {
  await assert.rejects(
    stopProcessingExecution(async () => {
      throw new Error("Cannot connect to the Docker daemon");
    }, Promise.resolve()),
    /Cannot connect/,
  );
});
