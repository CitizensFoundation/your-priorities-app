import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  stat,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { VmSessionStartPayload } from "../contracts/index.js";
import { CodexAdapter, type JsonRpcMessage } from "../vm/codex/codexAdapter.js";
import { OfflineCodexTransport } from "./manual/offlineProviders.js";

function session(root: string, key: string): VmSessionStartPayload {
  return {
    commandId: "command",
    sessionId: "session",
    runId: "run",
    runStepId: "step",
    nodeId: "node",
    workspaceId: "workspace",
    vmHostId: "host",
    runtimeProfileId: "runtime",
    authProfileId: "auth",
    layout: {
      rootPath: root,
      workspacePath: `${root}/workspace`,
      codexHomePath: `${root}/codex-home`,
      artifactsPath: `${root}/artifacts`,
      cachePath: `${root}/cache`,
    },
    runtimeSnapshot: {},
    inputPayload: {},
    initialTurnMode: "deferred",
    auth: {
      provider: "openai",
      authMode: "openai_api_key",
      metadata: { openAiApiKeyMaterial: { apiKey: key } },
    },
  };
}

test("interrupting the requested chat leaves the concurrent detached review running", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "yp-concurrent-review-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const transport = new OfflineCodexTransport();
  const request = transport.request.bind(transport);
  const interrupts: unknown[] = [];
  let emit!: (message: JsonRpcMessage) => void;
  transport.onNotification = (listener) => { emit = listener; };
  transport.request = async (method: string, params?: unknown) => {
    if (method === "thread/start")
      return { thread: { id: (params as { ephemeral?: boolean }).ephemeral ? "side" : "main" } };
    if (method === "turn/start") return { turn: { id: "chat" } };
    if (method === "review/start") return { reviewThreadId: "side", turn: { id: "review" } };
    if (method === "turn/interrupt") {
      interrupts.push(params);
      if (interrupts.length === 1)
        emit({
          method: "turn/completed",
          params: { threadId: "main", turn: { id: "chat", status: "interrupted" } },
        });
      return {};
    }
    return request(method);
  };
  const adapter = new CodexAdapter({ env: {}, transportFactory: () => transport });
  t.after(() => adapter.closeAll());
  const start = await adapter.startSession(session(root, "sk-fake-session-test-key-only"));
  const base = { sessionId: "session", codexThreadId: start.codexThreadId };
  const chat = await adapter.startTurn({
    ...base, commandId: "chat", input: [{ type: "text", text: "Hello" }],
  });
  await adapter.startReview({
    ...base, commandId: "review", delivery: "detached",
    target: { type: "custom", instructions: "Review the changes." },
  });
  emit({ method: "turn/started", params: { threadId: "side", turn: { id: "worker" } } });
  const result = await adapter.interruptTurn({
    ...base, commandId: "stop-chat", codexTurnId: chat.codexTurnId,
  });
  assert.equal(result.result?.interruptedTurnId, "chat");
  assert.deepEqual(interrupts, [{ threadId: "main", turnId: "chat" }]);
  // No new review events arrive. The session must still know its worker.
  await adapter.pauseSession({ ...base, commandId: "pause" });
  assert.deepEqual(interrupts[1], { threadId: "side", turnId: "worker" });
});

test("detached Codex reviews use separate inline threads on both initial request and retry", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "yp-review-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const transport = new OfflineCodexTransport();
  const request = transport.request.bind(transport);
  const reviews: unknown[] = [];
  const releases: unknown[] = [];
  const interrupts: unknown[] = [];
  let emit!: (message: JsonRpcMessage) => void;
  transport.onNotification = (listener) => { emit = listener; };
  let thread = 0;
  transport.request = async (method: string, params?: unknown) => {
    if (method === "thread/start") return { thread: { id: "thread-" + ++thread } };
    if (method === "thread/unsubscribe") {
      releases.push(params);
      return { status: "unsubscribed" };
    }
    if (method === "turn/interrupt") {
      interrupts.push(params);
      emit({
        method: "turn/completed",
        params: { threadId: "thread-3", turn: { id: "reviewed", status: "interrupted" } },
      });
      return {};
    }
    if (method !== "review/start") return request(method);
    reviews.push(params);
    if (reviews.length === 1) throw new Error("429 rate limit exceeded");
    return { reviewThreadId: "thread-" + thread, turn: { id: "reviewed" } };
  };
  const adapter = new CodexAdapter({
    env: { YP_LIVE_WORKFLOW_CODEX_RETRY_INITIAL_DELAY_MS: "10" },
    transportFactory: () => transport,
  });
  t.after(() => adapter.closeAll());
  const started = await adapter.startSession(session(root, "sk-fake-session-test-key-only"));
  const target = { type: "custom", instructions: "Check the changes." } as const;
  const response = await adapter.startReview({
    commandId: "review",
    sessionId: "session",
    codexThreadId: started.codexThreadId,
    delivery: "detached",
    target,
  });
  assert.equal(response.result?.retryScheduled, true);
  assert.equal(response.codexThreadId, "thread-1");
  for (let i = 0; i < 100 && reviews.length < 2; i++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(reviews, [
    { threadId: "thread-2", delivery: "inline", target },
    { threadId: "thread-3", delivery: "inline", target },
  ]);
  assert.deepEqual(releases, [{ threadId: "thread-2" }]);
  emit({
    method: "turn/started",
    params: { threadId: "thread-3", turn: { id: "worker-3" } },
  });
  const interrupted = await adapter.interruptTurn({
    sessionId: "session",
    commandId: "interrupt",
    codexThreadId: started.codexThreadId,
    codexTurnId: "reviewed",
  });
  assert.deepEqual(interrupts, [{ threadId: "thread-3", turnId: "worker-3" }]);
  assert.equal(interrupted.result?.interruptedTurnId, "reviewed");
  assert.deepEqual(releases, [{ threadId: "thread-2" }, { threadId: "thread-3" }]);
  // The server reports closure later, after it has acknowledged unsubscribe.
  for (const threadId of ["thread-2", "thread-3"])
    emit({ method: "thread/closed", params: { threadId } });
  const paused = await adapter.pauseSession({ sessionId: "session", commandId: "pause" });
  assert.equal(paused.codexThreadId, started.codexThreadId);
});

// The fake transport imitates app-server's credential file without calling OpenAI.
test("API-key sessions isolate and remove temporary credentials while retaining thread history", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "yp-api-key-session-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const key = "sk-fake-session-test-key-only";
  let temporary = "";
  const adapter = new CodexAdapter({
    env: {},
    transportFactory: (launch) => {
      temporary = launch.codexHomePath;
      assert.ok(!JSON.stringify(launch.env).includes(key));
      const transport = new OfflineCodexTransport();
      const request = transport.request.bind(transport);
      transport.request = async (method: string) => {
        if (method === "account/login/start") {
          await writeFile(
            path.join(temporary, "auth.json"),
            JSON.stringify({ OPENAI_API_KEY: key }),
            { mode: 0o600 },
          );
          await writeFile(
            path.join(temporary, "sessions", "history.jsonl"),
            "fake thread history",
          );
        }
        return request(method);
      };
      return transport;
    },
  });
  t.after(() => adapter.closeAll());
  await mkdir(path.join(root, "workspace"));
  await adapter.startSession(session(root, key));
  assert.ok(!temporary.startsWith(`${root}/`));
  assert.ok(
    (await readFile(path.join(temporary, "auth.json"), "utf8")).includes(key),
  );
  await assert.rejects(stat(path.join(root, "codex-home/auth.json")), {
    code: "ENOENT",
  });
  assert.equal(await adapter.closeSession("session"), true);
  await assert.rejects(stat(temporary), { code: "ENOENT" });
  assert.equal(
    await readFile(
      path.join(root, "codex-home/sessions/history.jsonl"),
      "utf8",
    ),
    "fake thread history",
  );
});
