import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

async function eventually(check: () => Promise<boolean>, description: string) {
  const deadline = Date.now() + 10_000;
  do {
    if (await check()) return;
    await delay(50);
  } while (Date.now() < deadline);
  assert.fail(description);
}

export function checkWorkerStartup(ctx: TestContext) {
  return ctx.test(
    "every BullMQ handler starts and the worker processes a local job",
    async () => {
      assert.ok(process.env.YP_TEST_REDIS_URL);
      assert.equal(process.env.REDIS_URL, process.env.YP_TEST_REDIS_URL);
      const { default: queue } =
        await import("../../src/services/workers/queue.cjs");
      const { jobNames } =
        await import("../../src/services/workers/registry.js");
      assert.ok(queue.queuePrefix.startsWith("backend-test-"));
      try {
        await import("../../src/services/workers/main.js");
        const queues = jobNames.map((name) => queue.getQueue(name));
        await eventually(async () => {
          const counts = await Promise.all(
            queues.map((q) => q.getWorkersCount()),
          );
          return counts.every((count) => count === 1);
        }, "expected one worker for each queue");
        // This handler needs no provider, changes no records and schedules no other jobs.
        const name = "process-similarities";
        const job = await queue.getQueue(name).add(
          name,
          { type: "update-collection" },
          {
            removeOnComplete: false,
            removeOnFail: false,
          },
        );
        try {
          await eventually(async () => {
            const state = await job.getState();
            assert.notEqual(state, "failed");
            return state === "completed";
          }, "worker did not acknowledge the job");
        } finally {
          await job.remove();
        }
      } finally {
        await queue.close();
      }
    },
  );
}
