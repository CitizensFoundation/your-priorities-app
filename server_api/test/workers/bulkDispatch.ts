import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { JobsOptions } from "bullmq";
import { statusEntry } from "../../src/models/bulk_status_update.js";
import { deletionFixture } from "./deletion.js";
import type { WorkerFixture } from "./index.js";

export async function checkBulkDispatch(fixture: WorkerFixture) {
  const { ctx, db, user } = fixture;
  const { processBulkStatusUpdate } =
    await import("../../src/services/workers/bulk_status_update.js");
  const { dispatchBulkActivities, recoverBulkDispatches } =
    await import("../../src/services/engine/posts/bulkDispatch.js");
  const { default: queue } =
    await import("../../src/services/workers/queue.cjs");
  const { YpQueue, queueOptions } =
    await import("../../src/services/workers/queue.js");
  await ctx.test(
    "recovery keeps pending work if an older client already soft-deleted the update",
    async (t) => {
      const update = await db.BulkStatusUpdate.create({
        name: "Legacy removal",
        deleted: true,
      });
      const event = await db.AcActivity.create({
        status: "active",
        access: db.AcActivity.ACCESS_PRIVATE,
        type: "activity.bulk.status.update",
      });
      const where = { bulk_status_update_id: update.id, activity_id: event.id };
      await db.BulkStatusDispatch.create(where);
      const enqueue = t.mock.method(queue, "enqueue", async () => {});
      try {
        await recoverBulkDispatches();
        assert.equal(await db.BulkStatusDispatch.count({ where }), 1);
        assert.equal(enqueue.mock.callCount(), 0);
        await db.BulkStatusUpdate.unscoped().update(
          { deleted: false },
          { where: { id: update.id } },
        );
        await recoverBulkDispatches();
        assert.equal(enqueue.mock.callCount(), 1);
        assert.equal(await db.BulkStatusDispatch.count({ where }), 0);
      } finally {
        await db.BulkStatusDispatch.destroy({ where });
      }
    },
  );
  await ctx.test(
    "bulk summaries include active voters of either sign only for posts in the status summary",
    async (t) => {
      const { client, community, group, post, author } = await deletionFixture(
        fixture,
        "summary-recipients",
      );
      const [down, withdrawn, message, move] = await db.User.bulkCreate(
        ["Negative", "Withdrawn", "Message", "Move"].map((name) => ({
          name,
          status: "active",
        })),
      );
      const destination = await db.Group.create({
        name: "Destination",
        community_id: community.id,
        access: 0,
      });
      const [messagePost, movedPost] = await db.Post.bulkCreate(
        ["Message only", "Move only"].map((name) => ({
          ...client,
          name,
          description: "Test",
          user_id: user.id,
          group_id: group.id,
          content_type: 0,
          status: "published",
        })),
      );
      await post.update({ official_status: 1 });
      const votes = [
        { post_id: post.id, user_id: down.id, value: -2 },
        { post_id: post.id, user_id: withdrawn.id, value: 0 },
        { post_id: messagePost.id, user_id: message.id, value: 1 },
        { post_id: movedPost.id, user_id: move.id, value: 1 },
      ];
      await db.Endorsement.bulkCreate(
        votes.map((vote) => ({ ...client, ...vote, status: "active" })),
      );
      const update = await db.BulkStatusUpdate.create({
        name: "Mixed changes",
        community_id: community.id,
        user_id: user.id,
        config: {
          groups: [
            {
              id: group.id,
              name: group.name,
              posts: [
                { ...statusEntry(post), newOfficialStatus: 0 },
                {
                  ...statusEntry(messagePost),
                  uniqueStatusMessage: "A message",
                },
                { ...statusEntry(movedPost), moveToGroupId: destination.id },
              ],
            },
          ],
        },
      });
      const ids: number[] = [];
      t.mock.method(
        queue,
        "enqueue",
        async (_name: string, data: { id: number }) => {
          ids.push(data.id);
        },
      );
      await processBulkStatusUpdate({ bulkStatusUpdateId: update.id });
      assert.ok((await update.reload()).sent_at);
      assert.equal((await movedPost.reload()).group_id, destination.id);
      assert.equal((await post.reload()).official_status, 0);
      const events = await db.AcActivity.findAll({ where: { id: ids } });
      const recipients = events.filter(
        (event) => event.type === "activity.bulk.status.update",
      );
      assert.deepEqual(
        new Set(recipients.map((event) => event.user_id)),
        new Set([author.id, down.id]),
      );
      assert.equal(events.length, 4);
      assert.ok(events.some((event) => event.post_id === messagePost.id));
    },
  );
  await ctx.test(
    "a failure in a later dispatch batch leaves only unaccepted activities pending",
    async (t) => {
      const update = await db.BulkStatusUpdate.create({
        name: "Large dispatch",
      });
      const activities = await db.AcActivity.bulkCreate(
        Array.from({ length: 105 }, () => ({
          status: "active",
          access: db.AcActivity.ACCESS_PRIVATE,
          type: "activity.post.status.change",
          object: { bulkStatusUpdate: true },
        })),
      );
      const ids = activities.map((row) => row.id);
      const where = { bulk_status_update_id: update.id };
      await db.BulkStatusDispatch.bulkCreate(
        ids.map((activity_id) => ({ ...where, activity_id })),
      );
      const accepted: number[] = [];
      let fail = true;
      t.mock.method(
        queue,
        "enqueue",
        async (_name: string, { id }: { id: number }) => {
          if (fail && accepted.length === 102) throw new Error("late failure");
          accepted.push(id);
        },
      );
      await assert.rejects(dispatchBulkActivities(update.id), /late failure/);
      assert.equal((await update.reload()).sent_at, null);
      assert.equal(await db.BulkStatusDispatch.count({ where }), 3);
      fail = false;
      await recoverBulkDispatches();
      assert.ok((await update.reload()).sent_at);
      assert.equal(await db.BulkStatusDispatch.count({ where }), 0);
      assert.deepEqual(accepted, ids);
    },
  );
  await ctx.test(
    "bulk recovery respects live leases and deduplicates completed Redis jobs after a lost reply",
    async (t) => {
      const url = process.env.YP_TEST_REDIS_URL;
      assert.ok(url);
      const { post, group, community } = await deletionFixture(
        fixture,
        "lost-redis-reply",
      );
      const update = await db.BulkStatusUpdate.create({
        name: "Lost reply",
        community_id: community.id,
        user_id: user.id,
        config: {
          groups: [
            {
              id: group.id,
              name: group.name,
              posts: [{ ...statusEntry(post), newOfficialStatus: 3 }],
            },
          ],
        },
      });
      const redis = new YpQueue(
        queueOptions({ REDIS_URL: url, MAIN_QUEUE_NAME: randomUUID() }),
      );
      const received: number[] = [];
      const attempts: number[] = [];
      const transport = redis.getQueue("process-activity");
      const waitForCompleted = async (count: number) => {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          if ((await transport.getCompletedCount()) >= count) return;
          await delay(10);
        }
        assert.fail("BullMQ did not complete pending activities");
      };
      try {
        redis.process("process-activity", 1, (job, done) => {
          received.push(Number(job.data.id));
          done();
        });
        t.mock.method(
          queue,
          "enqueue",
          async (
            name: "process-activity",
            data: { id: number },
            priority: "high",
            options: JobsOptions,
          ) => {
            attempts.push(data.id);
            await redis.enqueue(name, data, priority, options);
            if (attempts.length === 1)
              throw new Error("Lost reply after enqueue");
          },
        );
        await assert.rejects(
          processBulkStatusUpdate({ bulkStatusUpdateId: update.id }),
          /Lost reply/,
        );
        const where = { bulk_status_update_id: update.id };
        const pending = await db.BulkStatusDispatch.findAll({
          where,
          order: [["activity_id", "asc"]],
        });
        const ids = pending.map((row) => row.activity_id);
        assert.equal(ids.length, 2);
        assert.equal((await update.reload()).sent_at, null);
        await waitForCompleted(1);
        // Simulate another worker claiming the batch, then dying before acknowledgment.
        await db.BulkStatusDispatch.update(
          { lease_until: new Date(Date.now() + 60_000) },
          { where },
        );
        await recoverBulkDispatches();
        assert.deepEqual(attempts, [ids[0]]);
        await db.BulkStatusDispatch.update(
          { lease_until: new Date(0) },
          { where },
        );
        await Promise.all([recoverBulkDispatches(), recoverBulkDispatches()]);
        await waitForCompleted(2);
        assert.deepEqual(attempts, [ids[0], ...ids]);
        assert.deepEqual(received, ids);
        assert.equal(await db.BulkStatusDispatch.count({ where }), 0);
        assert.ok((await update.reload()).sent_at);
        assert.equal(
          await db.PostStatusChange.count({ where: { post_id: post.id } }),
          1,
        );
      } finally {
        await redis.close();
      }
    },
  );
}
