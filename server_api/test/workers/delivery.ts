import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import type { WorkerFixture } from "./index.js";
import { completed } from "../../src/utils/callback.js";
import type { AcActivity, Post } from "../../src/models/instances.js";

export async function checkDelivery({
  ctx,
  db,
  domain,
  community,
  group,
  user,
  jobs,
  post,
}: WorkerFixture & { post: Post }) {
  const { default: worker } =
    await import("../../src/services/workers/notification_delivery.js");
  const processId = (id: number) =>
    completed((done) => worker.process({ id }, done));
  async function deliver(
    type: string,
    extra: Partial<AcActivity> = {},
    recipient: number | null = user.id,
  ) {
    const activity = await db.AcActivity.create({
      user_id: user.id,
      group_id: group.id,
      community_id: community.id,
      domain_id: domain.id,
      type: type.replace("notification.", "activity."),
      status: "active",
      access: 0,
      ...extra,
    });
    const notification = await db.AcNotification.create({
      priority: 100,
      type,
      user_id: recipient,
    });
    await notification.addAcActivity(activity);
    await processId(notification.id);
  }
  await ctx.test(
    "delivery handles email-only invites, password changes and missing activities",
    async () => {
      const count = jobs.length;
      await deliver(
        "notification.user.invite",
        {
          object: {
            email: "invitee@example.invalid",
            token: "invite-token",
            sender_name: "Admin",
            invite_link: "https://example.invalid",
          },
          domain_id: null,
          community_id: null,
        },
        null,
      );
      assert.partialDeepStrictEqual(jobs[count], {
        name: "send-one-email",
        priority: "critical",
        data: {
          template: "user_invite",
          subject: { contentName: group.name },
          token: "invite-token",
          user: { id: null, email: "invitee@example.invalid" },
          community: { id: community.id },
          domain: { id: domain.id },
        },
      });
      await deliver("notification.password.changed");
      assert.equal(jobs.length, count + 1);
      await deliver("notification.password.changed", {
        object: { token: "changed" },
      });
      assert.partialDeepStrictEqual(jobs.at(-1), {
        name: "send-one-email",
        data: {
          template: "password_changed",
          user: { id: user.id },
          token: "changed",
        },
      });
      await assert.rejects(processId(99999999), /Notification not found/);
    },
  );
  await ctx.test(
    "status and moderation messages keep rendering data and omit reporter details",
    async () => {
      const count = jobs.length;
      const change = await db.PostStatusChange.create({
        post_id: post.id,
        user_id: user.id,
        status: "published",
        status_changed_to: "successful",
        content: "Update",
        ip_address: "127.0.0.1",
        user_agent: "delivery",
      });
      const context = { post_id: post.id, post_status_change_id: change.id };
      await deliver("notification.post.status.change", {
        ...context,
        object: { bulkStatusUpdate: true },
      });
      assert.equal(jobs.length, count);
      await deliver("notification.post.status.change", context);
      assert.partialDeepStrictEqual(jobs.at(-1), {
        priority: "high",
        data: {
          template: "post_status_change",
          post: { name: post.name },
          status_changed_to: "successful",
          content: "Update",
        },
      });
      await post.update({
        data: {
          moderation: {
            lastReportedBy: [
              {
                date: new Date(),
                source: "visionAPI",
                userId: user.id,
                userEmail: "reporter@example.invalid",
              },
            ],
            toxicityScore: 0.713,
          },
        },
      });
      await deliver("notification.report.content", { post_id: post.id });
      assert.partialDeepStrictEqual(jobs.at(-1), {
        priority: "critical",
        data: {
          template: "post_activity",
          moderation: { toxicityScorePercent: "71%" },
          isAutomatedVision: true,
          isReportingContent: true,
        },
      });
      assert.doesNotMatch(
        JSON.stringify(jobs.at(-1)),
        /reporter@example|notifications_settings|configuration/,
      );
    },
  );
  await ctx.test(
    "a recent delivery suppresses repeat point messages until an admin subscribes",
    async (t) => {
      assert.ok(process.env.YP_TEST_REDIS_URL);
      const { default: redis } =
        await import("../../src/services/utils/redisConnection.js");
      t.after(() => redis.close());
      const prefix = randomUUID() + ":";
      const get = redis.get.bind(redis),
        setEx = redis.setEx.bind(redis);
      t.mock.method(redis, "get", (key: string) => get(prefix + key));
      t.mock.method(
        redis,
        "setEx",
        (key: string, seconds: number, value: string) =>
          setEx(prefix + key, seconds, value),
      );
      const count = jobs.length;
      const postNote = await db.AcNotification.findOne({
        where: { type: "notification.post.new", user_id: user.id },
        rejectOnEmpty: true,
      });
      const pointNote = await db.AcNotification.findOne({
        where: { type: "notification.point.new", user_id: user.id },
        rejectOnEmpty: true,
      });
      await processId(postNote.id);
      assert.partialDeepStrictEqual(jobs[count], {
        priority: "medium",
        data: {
          template: "post_activity",
          subject: { contentName: post.name },
        },
      });
      assert.ok((await redis.ttl(prefix + "uelim_V1_" + user.id)) > 3500);
      await processId(pointNote.id);
      assert.equal(jobs.length, count + 1);
      await group.addGroupAdmin(user);
      await processId(pointNote.id);
      assert.partialDeepStrictEqual(jobs[count + 1], {
        priority: "medium",
        data: { template: "point_activity", point: { content: "New point" } },
      });
    },
  );
  await ctx.test(
    "the dormant digest command counts only overdue linked notifications and never delivers them",
    async () => {
      const { pendingDigests } =
        await import("../../src/services/engine/notifications/process_delayed_notifications.js");
      const note = await db.AcNotification.findOne({
        where: { user_id: user.id },
        rejectOnEmpty: true,
      });
      const batch = await db.AcDelayedNotification.create({
        frequency: 4,
        type: note.type,
        user_id: user.id,
        method: 2,
      });
      await batch.addAcNotification(note);
      const count = jobs.length;
      const totals = await pendingDigests(
        db,
        new Date(Date.now() + 15 * 24 * 3600 * 1000),
      );
      assert.deepEqual(
        totals.map((t) => t.count),
        [0, 0, 0, 1, 0],
      );
      assert.equal((await batch.reload()).delivered, false);
      assert.equal(jobs.length, count);
    },
  );
}
