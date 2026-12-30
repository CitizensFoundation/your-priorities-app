import assert from "node:assert/strict";
import type { WorkerFixture } from "./index.js";
import { completed } from "../../src/utils/callback.js";
import { deletionFixture } from "./deletion.js";
import { setTimeout as delay } from "node:timers/promises";

async function eventually(check: () => Promise<boolean>, description: string) {
  const deadline = Date.now() + 10_000;
  do {
    if (await check()) return;
    await delay(50);
  } while (Date.now() < deadline);
  assert.fail(description);
}

export function checkWorkerStartup(fixture: WorkerFixture) {
  const { ctx, db } = fixture;
  return ctx.test(
    "every BullMQ handler starts and the worker processes a local job",
    async () => {
      assert.ok(process.env.YP_TEST_REDIS_URL);
      assert.equal(process.env.REDIS_URL, process.env.YP_TEST_REDIS_URL);
      const { default: queue } =
        await import("../../src/services/workers/queue.cjs");
      const { jobNames } =
        await import("../../src/services/workers/registry.js");
      // A previous process committed an activity and stopped before enqueue.
      // There is no plan to replay or valid source post to reconstruct it from.
      const update = await db.BulkStatusUpdate.create({
        name: "Interrupted dispatch",
      });
      const activity = await db.AcActivity.create({
        type: "activity.post.status.change",
        status: "active",
        access: db.AcActivity.ACCESS_PRIVATE,
        object: { bulkStatusUpdate: true },
      });
      await db.BulkStatusDispatch.create({
        bulk_status_update_id: update.id,
        activity_id: activity.id,
      });
      // Stop after committing the approval notice and its link, before a
      // delivery is enqueued. This subscriber has no external email address.
      const { author, post } = await deletionFixture(
        fixture,
        "interrupted-approval",
      );
      await post.update({ status_changed_at: new Date() });
      const creation = await db.AcActivity.create({
        type: "activity.post.new",
        post_id: post.id,
        user_id: author.id,
        status: "active",
        access: db.AcActivity.ACCESS_PUBLIC,
      });
      await db.sequelize.transaction((transaction) =>
        completed((done) =>
          db.AcNotification.createNotificationFromActivity(
            { id: author.id },
            creation,
            "notification.post.new",
            "all_group",
            50,
            done,
            transaction,
          ),
        ),
      );
      const [notice] = await creation.getAcActivities();
      const approvalJob = () =>
        queue
          .getQueue("process-notification-delivery")
          .getJob(`approval-delivery-${notice.id}`);
      assert.ok(queue.queuePrefix.startsWith("backend-test-"));
      try {
        assert.equal(await approvalJob(), undefined);
        await import("../../src/services/workers/main.js");
        await eventually(
          async () => (await (await approvalJob())?.getState()) === "completed",
          "worker did not resume the committed approval notification",
        );
        assert.equal(await creation.countAcActivities(), 1);
        await eventually(async () => {
          const job = await queue
            .getQueue("process-activity")
            .getJob(`bulk-activity-${update.id}-${activity.id}`);
          return (await job?.getState()) === "completed";
        }, "worker did not resume the previous process's pending dispatch");
        assert.ok((await update.reload()).sent_at);
        assert.equal(
          await db.BulkStatusDispatch.count({
            where: { bulk_status_update_id: update.id },
          }),
          0,
        );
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
