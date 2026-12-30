import test from "node:test";
import assert from "node:assert/strict";
import {
  filterNotificationForDelivery,
  hiddenPointGroup,
} from "../src/services/engine/notifications/deliveryFilter.js";
import type { EmailJob } from "../src/services/workers/jobTypes.js";

const job: EmailJob = {
  template: "point_activity",
  user: { id: 42, email: "person@example.com" },
  group: { name: "visible-group" },
  subject: "A subject",
};
const immediate = { method: 2, frequency: 0 };
const member = async () => false;

function memory() {
  const sent: EmailJob[] = [];
  const writes: unknown[][] = [];
  const warnings: { message: string; userId: number | null }[] = [];
  const deps: Parameters<typeof filterNotificationForDelivery>[3] = {
    redis: {
      get: async () => null,
      setEx: async (...args) => writes.push(args),
    },
    send: (email) => {
      sent.push(email);
    },
    warn: (message, details) =>
      warnings.push({ message, userId: details.userId }),
  };
  return { sent, writes, warnings, deps };
}
test("a failed Redis suppression lookup still queues exactly one delivery", async () => {
  const { sent, writes, warnings, deps } = memory();
  deps.redis.get = async () => {
    throw new Error("redis down");
  };
  await filterNotificationForDelivery(job, immediate, member, deps);
  assert.deepEqual(warnings, [
    {
      message: "Redis suppression lookup failed, continuing delivery",
      userId: 42,
    },
  ]);
  assert.deepEqual(sent, [job]);
  assert.deepEqual(writes, [["uelim_V1_42", 3600, "{}"]]);
});
test("delivery reports a rejected email enqueue before writing suppression", async () => {
  const { sent, writes, deps } = memory();
  deps.send = async () => {
    throw new Error("Redis unavailable");
  };
  await assert.rejects(
    filterNotificationForDelivery(job, immediate, member, deps),
    /Redis unavailable/,
  );
  assert.deepEqual(sent, []);
  assert.deepEqual(writes, []);
});
test("a suppression write failure cannot retry an already queued email", async () => {
  const { sent, warnings, deps } = memory();
  deps.redis.setEx = async () => {
    throw new Error("redis down");
  };
  await filterNotificationForDelivery(job, immediate, member, deps);
  assert.deepEqual(sent, [job]);
  assert.equal(warnings.length, 1);
});
test("muted, browser-only, scheduled, anonymous and hidden recipients are skipped", async () => {
  const { sent, writes, deps } = memory();
  const skip = async (): Promise<boolean> =>
    assert.fail("unexpected admin lookup");
  for (const setting of [
    undefined,
    { method: 0, frequency: 0 },
    { method: 1, frequency: 0 },
    { method: 2, frequency: 1 },
  ])
    await filterNotificationForDelivery(job, setting, skip, deps);
  for (const email of [
    null,
    "anonymous",
    "42_anonymous@citizens.is",
    "@example.com",
  ])
    await filterNotificationForDelivery(
      { ...job, user: { id: 42, email } },
      immediate,
      skip,
      deps,
    );
  await filterNotificationForDelivery(
    { ...job, group: null },
    immediate,
    skip,
    deps,
  );
  await filterNotificationForDelivery(
    {
      ...job,
      point: { id: 1, content: "Test", Group: { name: hiddenPointGroup } },
    },
    immediate,
    skip,
    deps,
  );
  assert.deepEqual(sent, []);
  assert.deepEqual(writes, []);
});
test("only admins bypass the point activity suppression window", async () => {
  const { sent, deps } = memory();
  deps.redis.get = async () => "{}";
  await filterNotificationForDelivery(job, immediate, member, deps);
  assert.equal(sent.length, 0);
  await filterNotificationForDelivery(job, immediate, async () => true, deps);
  assert.deepEqual(sent, [job]);
});
