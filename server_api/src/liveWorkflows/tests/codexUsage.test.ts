import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ManualCodexUsage } from "./manual/codexUsage.js";
import { ManualSessionDelivery } from "./manual/sessionDelivery.js";
import { resolveManualConfig } from "./manual/environment.js";
import type {
  VmSessionEventPayload,
  VmSessionStartPayload,
} from "../contracts/index.js";
import { ManualOperatorAdapter } from "./manual/operatorAdapter.js";
import { ManualGreetingAdapter } from "./manual/greetingAdapter.js";
import { CodexAdapter } from "../vm/codex/codexAdapter.js";
import {
  threadParams,
  turnStartParams,
} from "../vm/codex/appServerRequests.js";

const config = resolveManualConfig({ codexServiceTier: "fast" });
const tokens = {
  inputTokens: 1000,
  cachedInputTokens: 200,
  cacheWriteInputTokens: 100,
  outputTokens: 100,
  reasoningOutputTokens: 80,
  totalTokens: 1100,
};
const cumulative = (n: number) =>
  Object.fromEntries(
    Object.entries(tokens).map(([key, value]) => [key, value * n]),
  );
function event(
  seq: number,
  type: VmSessionEventPayload["eventType"],
  turn = "turn-1",
  payload: Record<string, any> = {},
): VmSessionEventPayload {
  return {
    seq,
    eventType: type,
    codexThreadId: "thread",
    codexTurnId: turn,
    sessionId: "session",
    workspaceId: "workspace",
    vmHostId: "host",
    payload,
  };
}
function metric(seq: number, n: number, turn = "turn-1", model = "gpt-6-luna") {
  return event(seq, "metrics.updated", turn, {
    tokenUsage: { total: cumulative(n), last: tokens },
    billingContext: { model, serviceTier: "fast", lane: "openai_api" },
    privatePayloadMustNotPersist: "private sentinel",
  });
}

test("Codex usage persists across two turns, prices cache partitions, and never double-counts reasoning or replayed metrics", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "yp-codex-usage-"));
  try {
    const usage = new ManualCodexUsage(config, "api-key", directory);
    await usage.record(event(1, "turn.started"));
    await usage.record(metric(2, 1));
    await usage.record(metric(2, 1));
    await usage.record(metric(3, 1));
    await usage.record(event(4, "turn.completed"));
    await usage.record(event(5, "turn.started", "turn-2"));
    await usage.record(metric(6, 2, "turn-2"));
    await usage.record(event(7, "turn.completed", "turn-2"));
    const report = usage.report();
    assert.equal(report.usageComplete, true);
    assert.equal(report.responses, 2);
    assert.equal(report.turns, 2);
    assert.equal(report.estimatedCostMicros, 538); // Each response: 700*.2 + 200*.02 + 100*.25 + 100*1.
    assert.deepEqual(report.tokens, cumulative(2));
    assert.equal(report.appliedServiceTier, null); // The app-server event cannot establish the actual tier.
    const saved = await readFile(
      path.join(directory, "codex-usage.json"),
      "utf8",
    );
    assert.deepEqual(JSON.parse(saved), report);
    assert.equal(saved.includes("private sentinel"), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a failed Codex usage write leaves the next cumulative report writable", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "yp-usage-recovery-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = path.join(root, "reports");
  const usage = new ManualCodexUsage(config, "api-key", directory);
  await assert.rejects(usage.record(metric(1, 1)), { code: "ENOENT" });
  await mkdir(directory);
  await usage.record(event(2, "turn.completed"));
  const saved = JSON.parse(await readFile(path.join(directory, "codex-usage.json"), "utf8"));
  assert.deepEqual(saved, usage.report());
  assert.equal(saved.responses, 1);
  assert.equal(saved.usageComplete, true);
});

test("manual session delivery reports individual failures and keeps later events in order", async () => {
  let release!: () => void;
  const firstPost = new Promise<void>((resolve) => { release = resolve; });
  const sent: number[] = [];
  const delivery = new ManualSessionDelivery(
    {
      async record({ seq }) {
        if (seq === 2) throw new Error("Usage write failed");
      },
    },
    async ({ seq }) => {
      sent.push(seq);
      if (seq === 1) {
        await firstPost;
        throw new Error("Timeout");
      }
      if (seq === 3) throw new Error("HTTP 503");
    },
  );
  const events = [
    event(1, "turn.started"),
    metric(2, 1),
    metric(3, 2),
    event(4, "message.completed"),
    event(5, "turn.completed"),
  ];
  const results = Promise.allSettled(events.map((e) => delivery.publishSessionEvent(e)));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, [1]);
  release();
  await delivery.drain();
  assert.deepEqual(sent, [1, 2, 3, 4, 5]);
  assert.deepEqual(
    (await results).map((r) => r.status === "rejected" ? r.reason.message : "sent"),
    ["Timeout", "Usage write failed", "HTTP 503", "sent", "sent"],
  );
});

test("Codex usage survives an unfinished turn and missing prices are never reported as zero cost", async () => {
  const usage = new ManualCodexUsage(config, "api-key");
  await usage.record(event(1, "turn.started"));
  await usage.record(metric(2, 1));
  assert.equal(usage.report().usageComplete, false);
  assert.equal(usage.report().estimatedCostMicros, 269);
  const unpriced = new ManualCodexUsage(config, "api-key");
  await unpriced.record(metric(1, 1, "turn-1", "unknown-model"));
  await unpriced.record(event(2, "turn.completed"));
  assert.equal(unpriced.report().pricingComplete, false);
  assert.equal(unpriced.report().estimatedCostMicros, null);
  await usage.record(metric(3, 0));
  assert.equal(usage.report().usageComplete, false);
  assert.match(usage.report().issues.join(" "), /backwards/);
});

test("Codex long-context pricing uses each response input, not a thread's cumulative input", async () => {
  const usage = new ManualCodexUsage(config, "api-key");
  const large = {
    ...tokens,
    inputTokens: 300000,
    cachedInputTokens: 0,
    cacheWriteInputTokens: 0,
    totalTokens: 300100,
  };
  const first = metric(1, 1);
  first.payload.tokenUsage = { total: large, last: large };
  await usage.record(first);
  const second = metric(2, 2);
  second.payload.tokenUsage = {
    total: Object.fromEntries(
      Object.entries(large).map(([key, value]) => [
        key,
        value + tokens[key as keyof typeof tokens],
      ]),
    ),
    last: tokens,
  };
  await usage.record(second);
  await usage.record(event(3, "turn.completed"));
  assert.equal(usage.report().usageComplete, true);
  assert.deepEqual(
    usage.report().entries.map((entry) => entry.longContext),
    [true, false],
  );
  assert.equal(usage.report().estimatedCostMicros, 120150 + 269);
});

test("manual fast mode reaches Codex thread and turn settings without lowering max effort", async (t) => {
  const captured: VmSessionStartPayload[] = [];
  t.mock.method(
    CodexAdapter.prototype,
    "startSession",
    async (payload: VmSessionStartPayload) => {
      captured.push(payload);
      return {};
    },
  );
  const payload = {
    runtimeSnapshot: {
      modelDefaults: { model: "gpt-6-luna", reasoningEffort: "max" },
    },
    layout: { workspacePath: "/tmp/manual-workspace" },
  } as unknown as VmSessionStartPayload;
  for (const Adapter of [ManualOperatorAdapter, ManualGreetingAdapter])
    await new Adapter({}, "fast").startSession(payload);
  for (const candidate of captured) {
    assert.equal(threadParams(candidate).serviceTier, "fast");
    const turn = turnStartParams(candidate, [], {
      model: "gpt-6-luna",
      effort: "max",
    });
    assert.equal(turn.serviceTier, "fast");
    assert.equal(turn.effort, "max");
  }
});
