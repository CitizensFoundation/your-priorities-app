import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { JobsOptions } from "bullmq";
import { col, Op, where } from "sequelize";
import type { JobPayloads } from "../../src/services/workers/jobTypes.js";
import { completed } from "../../src/utils/callback.js";
import { deletionFixture } from "./deletion.js";
import type { WorkerFixture } from "./index.js";

export async function approveSubmission(groupId: number, id: number) {
  const { moderate } =
    await import("../../src/services/engine/moderation/process_moderation_items.js");
  await moderate(
    { key: "groupId", id: groupId },
    "approve",
    [{ id, modelType: "post" }],
    false,
  );
}

export async function checkApprovalDispatch(fixture: WorkerFixture) {
  const { ctx, db, user } = fixture;
  const { default: worker } =
    await import("../../src/services/workers/activity.js");
  const { default: queue } =
    await import("../../src/services/workers/queue.cjs");
  const { YpQueue, queueOptions } =
    await import("../../src/services/workers/queue.js");
  const { dispatchApprovalDeliveries } =
    await import("../../src/services/engine/notifications/approvalDispatch.js");
  const pending = (filter: Record<string, unknown>) =>
    db.GeneralDataStore.findAll({
      where: where(col("data"), Op.contains, JSON.stringify(filter)),
      order: [["id", "asc"]],
    });

  async function submission(slug: string, count: number) {
    const { post, community, group, domain } = await deletionFixture(
      fixture,
      slug,
    );
    await post.update({
      status: "blocked",
      data: { submittedBlocked: true },
    });
    const members = await db.User.bulkCreate(
      Array.from({ length: count }, (_, i) => ({
        name: "Follower " + i,
        email: slug + "-" + i + "@example.invalid",
        status: "active",
        last_login_at: i === 0 ? new Date() : null,
        notifications_settings: { all_group: { method: 2, frequency: 0 } },
      })),
    );
    await group.addGroupUsers(members);
    return { post, group, community, domain };
  }

  async function approved(slug: string, count: number) {
    const { post, group, community, domain } = await submission(slug, count);
    const event = await db.AcActivity.create({
      user_id: user.id,
      type: "activity.post.new",
      access: 0,
      status: "active",
      post_id: post.id,
      group_id: group.id,
      community_id: community.id,
      domain_id: domain.id,
    });
    await approveSubmission(group.id, post.id);
    const run = () =>
      completed((done) =>
        worker.process({ id: event.id, postApproval: true }, done),
      );
    return { event, run };
  }

  await ctx.test(
    "a failed approval trigger resumes from the committed creation and hands off to delivery atomically",
    async (t) => {
      const { dispatchApprovalRequests } =
        await import("../../src/services/engine/notifications/generate_post_notifications.js");
      const { default: delayed } =
        await import("../../src/services/workers/delayed_jobs.js");
      const { post, group } = await submission("approval-trigger", 1);
      const key = { type: "post-approval-request", postId: post.id };
      const attempts: { name: string; data: unknown; id?: string }[] = [];
      t.mock.method(
        queue,
        "enqueue",
        async (
          name: string,
          data: unknown,
          _priority: string,
          options: JobsOptions,
        ) => {
          attempts.push({ name, data, id: options.jobId });
          if (attempts.length === 1) throw new Error("Trigger unavailable");
        },
      );
      await approveSubmission(group.id, post.id);
      assert.equal((await post.reload()).status, "published");
      const [request] = await pending(key);
      assert.ok(request);
      assert.equal(attempts[0].name, "delayed-job");
      await dispatchApprovalRequests([request.id]);
      assert.deepEqual(attempts[1], attempts[0]);
      await completed((done) =>
        delayed.process(attempts[1].data as JobPayloads["delayed-job"], done),
      );
      // Simulate losing the callback between creation and activity processing.
      await dispatchApprovalRequests([request.id]);
      const created = await db.AcActivity.findOne({
        where: { post_id: post.id, type: "activity.post.new" },
        rejectOnEmpty: true,
      });
      assert.partialDeepStrictEqual(attempts[2], {
        name: "process-activity",
        data: { id: created.id, postApproval: true },
      });
      const replay = () =>
        completed((done) =>
          worker.process({ id: created.id, postApproval: true }, done),
        );
      const hook = "failedApprovalDelivery";
      db.GeneralDataStore.addHook("beforeCreate", hook, () => {
        throw new Error("No pending receipt");
      });
      try {
        await assert.rejects(replay(), /No pending receipt/);
      } finally {
        db.GeneralDataStore.removeHook("beforeCreate", hook);
      }
      assert.equal((await pending(key)).length, 1);
      assert.equal(await created.countAcActivities(), 0);
      await replay();
      assert.equal((await pending(key)).length, 0);
      assert.equal(attempts[3].name, "process-notification-delivery");
      assert.equal(await created.countAcActivities(), 1);
      await dispatchApprovalRequests([request.id]);
      assert.equal(attempts.length, 4);
    },
  );

  await ctx.test(
    "two dispatchers drain separate approval batches without duplicating recipients",
    async (t) => {
      const { event, run } = await approved("approval-batches", 101);
      const accepted: number[] = [];
      t.mock.method(
        queue,
        "enqueue",
        async (_name: string, { id }: { id: number }) => {
          accepted.push(id);
          if (accepted.length === 1) {
            // The first batch is waiting for Redis. The next dispatcher can
            // take the remaining recipient without touching that batch.
            await dispatchApprovalDeliveries(db);
            assert.equal(accepted.length, 2);
          }
        },
      );
      await run();
      await dispatchApprovalDeliveries(db);
      const notices = await event.getAcActivities();
      assert.equal(notices.length, 101);
      assert.deepEqual(accepted.sort(), notices.map(({ id }) => id).sort());
    },
  );

  await ctx.test(
    "worker restart respects an active approval lease and resumes an expired claim",
    async (t) => {
      const { event, run } = await approved("approval-lease", 1);
      const enqueued: number[] = [];
      t.mock.method(
        queue,
        "enqueue",
        async (_name: string, { id }: { id: number }) => {
          enqueued.push(id);
          if (enqueued.length === 1) throw new Error("Not queued");
        },
      );
      await assert.rejects(run(), /Not queued/);
      const key = { type: "post-approval-delivery", activityId: event.id };
      const [entry] = await pending(key);
      const setLease = (ms: number) =>
        entry.update({
          data: {
            ...entry.data,
            leaseUntil: new Date(Date.now() + ms).toISOString(),
          },
        });
      await setLease(60_000);
      await dispatchApprovalDeliveries(db);
      assert.equal(enqueued.length, 1);
      await setLease(-60_000);
      await dispatchApprovalDeliveries(db);
      assert.deepEqual(enqueued, [enqueued[0], enqueued[0]]);
      assert.equal((await pending(key)).length, 0);
    },
  );

  await ctx.test(
    "approval email retries deduplicate even after BullMQ removes the message body",
    async (t) => {
      const { event, run } = await approved("approval-email", 1);
      const { default: delivery } =
        await import("../../src/services/workers/notification_delivery.js");
      const { default: redis } =
        await import("../../src/services/utils/redisConnection.js");
      const writes = t.mock.method(redis, "setEx", async () => "OK");
      await run();
      const [notice] = await event.getAcActivities();
      const url = process.env.YP_TEST_REDIS_URL;
      assert.ok(url);
      const local = new YpQueue(
        queueOptions({ REDIS_URL: url, MAIN_QUEUE_NAME: randomUUID() }),
      );
      t.after(() => local.close());
      const name = "send-one-email";
      const transport = local.getQueue(name);
      const received: string[] = [];
      local.process(name, 1, (job, done) => {
        received.push(String(job.id));
        done();
      });
      const attempts: string[] = [];
      t.mock.method(
        queue,
        "enqueue",
        async (
          job: typeof name,
          data: JobPayloads["send-one-email"],
          priority: "medium",
          options: JobsOptions,
        ) => {
          assert.equal(job, name);
          assert.ok(options.jobId);
          attempts.push(options.jobId);
          await local.enqueue(job, data, priority, options);
          if (attempts.length === 1)
            throw new Error("Lost email acknowledgment");
        },
      );
      const deliver = () =>
        completed((done) => delivery.process({ id: notice.id }, done));
      await assert.rejects(deliver(), /Lost email acknowledgment/);
      assert.equal(writes.mock.callCount(), 0);
      const id = attempts[0];
      const deadline = Date.now() + 5000;
      while ((await transport.getJob(id)) && Date.now() < deadline)
        await delay(10);
      assert.equal(await transport.getJob(id), undefined);
      assert.equal(await transport.getDeduplicationJobId(id), id);
      assert.deepEqual(received, [id]);
      await deliver();
      assert.equal(writes.mock.callCount(), 1);
      assert.deepEqual(attempts, [id, id]);
      assert.equal(await transport.getJob(id), undefined);
      assert.deepEqual(received, [id]);
    },
  );

  await ctx.test(
    "approval replay resumes a rejected enqueue and skips both accepted and dismissed notices",
    async (t) => {
      const { event, run } = await approved("rejected-approval", 3);
      const attempts: { id: number; priority: string }[] = [];
      t.mock.method(
        queue,
        "enqueue",
        async (name: string, { id }: { id: number }, priority: string) => {
          assert.equal(name, "process-notification-delivery");
          attempts.push({ id, priority });
          if (attempts.length === 2) throw new Error("Redis unavailable");
        },
      );
      await assert.rejects(run(), /Redis unavailable/);
      const notices = await event.getAcActivities({ order: [["id", "asc"]] });
      assert.equal(notices.length, 3);
      const [first, second, dismissed] = notices;
      assert.deepEqual(
        attempts.map(({ id }) => id),
        [first.id, second.id],
      );
      await dismissed.update({ deleted: true });
      await Promise.all([run(), run()]);
      await run();
      assert.deepEqual(
        attempts.map(({ id }) => id),
        [first.id, second.id, second.id],
      );
      assert.deepEqual(attempts[1], attempts[2]);
      assert.equal(await event.countAcActivities({ scope: false }), 3);
    },
  );

  await ctx.test(
    "approval recovery deduplicates a completed BullMQ delivery after a lost Redis acknowledgment",
    async (t) => {
      const url = process.env.YP_TEST_REDIS_URL;
      assert.ok(url);
      const { event, run } = await approved("lost-approval", 1);
      const redis = new YpQueue(
        queueOptions({ REDIS_URL: url, MAIN_QUEUE_NAME: randomUUID() }),
      );
      const name = "process-notification-delivery";
      const received: number[] = [];
      const attempts: (string | undefined)[] = [];
      const transport = redis.getQueue(name);
      try {
        redis.process(name, 1, (job, done) => {
          if ("id" in job.data) received.push(Number(job.data.id));
          done();
        });
        t.mock.method(
          queue,
          "enqueue",
          async (
            job: typeof name,
            data: { id: number },
            priority: "medium" | "low",
            options: JobsOptions,
          ) => {
            assert.equal(priority, "medium");
            attempts.push(options.jobId);
            await redis.enqueue(job, data, priority, options);
            if (attempts.length === 1) throw new Error("Redis reply lost");
          },
        );
        await assert.rejects(run(), /Redis reply lost/);
        const [notification] = await event.getAcActivities();
        const deadline = Date.now() + 5000;
        while (
          (await transport.getCompletedCount()) < 1 &&
          Date.now() < deadline
        )
          await delay(10);
        assert.deepEqual(received, [notification.id]);
        await Promise.all([
          dispatchApprovalDeliveries(db),
          dispatchApprovalDeliveries(db),
        ]);
        await run();
        assert.ok(attempts[0]);
        assert.deepEqual(attempts, [attempts[0], attempts[0]]);
        assert.equal(await transport.getCompletedCount(), 1);
        assert.equal(await transport.getWaitingCount(), 0);
        assert.deepEqual(received, [notification.id]);
        assert.equal(await event.countAcActivities(), 1);
      } finally {
        await redis.close();
      }
    },
  );
}
