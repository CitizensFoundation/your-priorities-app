import { checkDelivery } from "./delivery.js";
import assert from "node:assert/strict";
import type { WorkerFixture } from "./index.js";
import { completed } from "../../src/utils/callback.js";
import type { AcActivity } from "../../src/models/instances.js";

export async function checkActivity({
  ctx,
  db,
  domain,
  user,
  jobs,
}: WorkerFixture) {
  const { default: worker } =
    await import("../../src/services/workers/activity.js");
  const client = { ip_address: "127.0.0.1", user_agent: "activity-worker" };
  const enabled = { method: 2, frequency: 0 };
  const owner = await db.User.create({
    name: "Subscribed",
    email: "subscriber@example.invalid",
    status: "active",
    notifications_settings: {
      all_community: enabled,
      all_group: enabled,
      my_posts: enabled,
      my_points: enabled,
      my_points_endorsements: enabled,
      my_posts_endorsements: enabled,
    },
  });
  const silent = await db.User.create({
    name: "Silent",
    email: "silent@example.invalid",
    status: "active",
    notifications_settings: { all_community: { method: 0, frequency: 0 } },
  });
  const community = await db.Community.create({
    ...client,
    domain_id: domain.id,
    user_id: owner.id,
    access: 0,
    name: "Notifications",
    hostname: "notifications",
  });
  const group = await db.Group.create({
    user_id: owner.id,
    access: 0,
    name: "Activity",
    community_id: community.id,
  });
  await community.addCommunityUser(owner);
  await community.addCommunityUser(silent);
  await group.addGroupUser(owner);
  const post = await db.Post.create({
    ...client,
    name: "Notify",
    description: "New post",
    user_id: owner.id,
    status: "published",
    group_id: group.id,
    content_type: 0,
  });
  const point = await db.Point.create({
    ...client,
    content: "New point",
    user_id: owner.id,
    status: "published",
    post_id: post.id,
    value: 1,
  });
  async function processActivity(
    type: string,
    extra: Partial<AcActivity> = {},
  ) {
    const activity = await db.AcActivity.create({
      type,
      user_id: user.id,
      group_id: group.id,
      community_id: community.id,
      domain_id: domain.id,
      post_id: post.id,
      status: "active",
      access: 0,
      ...extra,
    });
    await completed((done) => worker.process({ id: activity.id }, done));
    return activity;
  }
  await ctx.test(
    "community and group membership notify a subscribed user once and skip muted users",
    async () => {
      const count = jobs.length;
      await processActivity("activity.post.new");
      await processActivity("activity.point.new", { point_id: point.id });
      assert.equal(jobs.length, count + 2);
      const rows = await db.AcNotification.findAll({
        where: { user_id: owner.id },
        order: [["id", "asc"]],
      });
      assert.deepEqual(
        rows.map((row) => [row.type, row.from_notification_setting]),
        [
          ["notification.post.new", "all_community"],
          ["notification.point.new", "my_posts"],
        ],
      );
      for (const [idx, row] of rows.entries()) {
        assert.partialDeepStrictEqual(jobs[count + idx], {
          name: "process-notification-delivery",
          data: { id: row.id },
        });
      }
      assert.equal(
        await db.AcNotification.count({ where: { user_id: silent.id } }),
        0,
      );
      await processActivity("activity.point.new", {
        sub_type: "bulkOperation",
        context: { silentMode: true },
      });
      await processActivity("activity.post.status.change", {
        object: { bulkStatusUpdate: true },
      });
      assert.equal(jobs.length, count + 2);
    },
  );
  await ctx.test(
    "votes on one item group different people, suppress repeats and reopen after the grouping interval",
    async () => {
      const count = jobs.length;
      const type = "activity.post.endorsement.new";
      await processActivity(type);
      await processActivity(type);
      await processActivity(type, { user_id: silent.id });
      const where = {
        user_id: owner.id,
        type: "notification.post.endorsement",
      };
      const rows = await db.AcNotification.findAll({ where });
      assert.equal(rows.length, 1);
      assert.equal((await rows[0].getAcActivities()).length, 2);
      assert.equal(jobs.length, count + 2);
      await db.AcNotification.update(
        { created_at: new Date(Date.now() - 7 * 3600 * 1000) },
        { where },
      );
      await processActivity(type);
      assert.equal(await db.AcNotification.count({ where }), 2);
      await community.update({
        configuration: { muteNotificationsForEndorsements: true },
      });
      await processActivity("activity.post.opposition.new");
      assert.equal(jobs.length, count + 3);
      await processActivity("activity.point.helpful.new", {
        point_id: point.id,
      });
      assert.equal(
        await db.AcNotification.count({
          where: { user_id: owner.id, type: "notification.point.quality" },
        }),
        1,
      );
    },
  );
  await ctx.test(
    "priority notification destinations support email-only invites and direct recipients",
    async () => {
      const invite = await processActivity("activity.user.invite", {
        actor: { user_id: null },
        object: { email: "invite@example.invalid" },
      });
      const [notification] = await invite.getAcActivities();
      assert.equal(notification.user_id, null);
      assert.equal(notification.priority, 70);
      const changed = await processActivity("activity.password.changed", {
        actor: { user: { id: owner.id } },
      });
      assert.equal((await changed.getAcActivities())[0].user_id, owner.id);
      await assert.rejects(
        completed((done) => worker.process({ id: 9999999 }, done)),
        /Activity not found/,
      );
    },
  );
  await checkDelivery({
    ctx,
    db,
    domain,
    community,
    group,
    user: owner,
    post,
    jobs,
  });
}
