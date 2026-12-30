import { join } from "node:path";
import Backend from "i18next-fs-backend";
import i18n from "../../src/services/utils/i18n.js";
import { checkDelivery } from "./delivery.js";
import { approveSubmission } from "./approvalDispatch.js";
import { overlap } from "./overlap.js";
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
  await i18n.use(Backend).init({
    lng: "en",
    fallbackLng: "en",
    backend: {
      loadPath: join(
        import.meta.dirname,
        "../../src/services/locales/{{lng}}/translation.json",
      ),
    },
  });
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
    extra: Partial<AcActivity["dataValues"]> = {},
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
  async function approvedIdea(groupId: number) {
    const idea = await db.Post.create({
      ...client,
      name: "Approved",
      description: "Announcement",
      user_id: user.id,
      group_id: groupId,
      content_type: db.Post.CONTENT_IDEA,
      status: "blocked",
      data: { submittedBlocked: true },
    });
    await approveSubmission(groupId, idea.id);
    return idea.reload();
  }
  await ctx.test(
    "an approval waiting on the creation activity rechecks publication before sending",
    async () => {
      const approved = await approvedIdea(group.id);
      const event = await db.AcActivity.create({
        type: "activity.post.new",
        user_id: user.id,
        group_id: group.id,
        post_id: approved.id,
        community_id: community.id,
        domain_id: domain.id,
        status: "active",
        access: 0,
      });
      const before = jobs.length;
      const run = () =>
        completed((done) =>
          worker.process({ id: event.id, postApproval: true }, done),
        );
      await overlap(
        db,
        async (transaction) => {
          await approved.update({ status: "blocked" }, { transaction });
          await db.AcActivity.findByPk(event.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          });
        },
        run,
      );
      assert.equal(await event.countAcActivities(), 0);
      assert.equal(jobs.length, before);
      // The failed publication check consumed the request. Replaying it
      // after another approval cannot announce this idea for the first time.
      await approveSubmission(group.id, approved.id);
      await run();
      assert.equal(await event.countAcActivities(), 0);
    },
  );
  await ctx.test(
    "approval notices roll back together, queue only once and stay dismissed during delayed replay",
    async () => {
      const second = await db.User.create({
        name: "Second subscriber",
        status: "active",
        notifications_settings: { all_group: enabled },
      });
      const otherGroup = await db.Group.create({
        name: "Approval",
        community_id: community.id,
        access: 0,
      });
      await otherGroup.addGroupUser(second);
      const approved = await approvedIdea(otherGroup.id);
      const event = await db.AcActivity.create({
        type: "activity.post.new",
        user_id: user.id,
        group_id: otherGroup.id,
        post_id: approved.id,
        community_id: community.id,
        domain_id: domain.id,
        status: "active",
        access: 0,
      });
      const run = (postApproval: boolean) =>
        completed((done) =>
          worker.process({ id: event.id, postApproval }, done),
        );
      const before = jobs.length;
      let attempts = 0;
      const hook = "failSecondNotification";
      db.AcNotification.addHook("beforeCreate", hook, () => {
        if (++attempts === 2) throw new Error("second notification failed");
      });
      try {
        await assert.rejects(run(true), /second notification failed/);
      } finally {
        db.AcNotification.removeHook("beforeCreate", hook);
      }
      assert.equal(await event.countAcActivities(), 0);
      assert.equal(jobs.length, before);
      await Promise.all([run(false), run(true)]);
      const notices = await event.getAcActivities();
      assert.deepEqual(
        notices.map((row) => row.user_id).sort(),
        [owner.id, second.id].sort(),
      );
      assert.equal(jobs.length, before + 2);
      for (const notice of notices) await notice.update({ deleted: true });
      await run(false);
      assert.equal(jobs.length, before + 2);
      assert.equal(await event.countAcActivities(), 0);
    },
  );
  await ctx.test(
    "an approved idea only reaches subscribers who can still see its group",
    async (t) => {
      const { default: delivery } =
        await import("../../src/services/workers/notification_delivery.js");
      const { emailWorker } =
        await import("../../src/services/workers/email.js");
      const { default: redis } =
        await import("../../src/services/utils/redisConnection.js");
      t.mock.method(redis, "setEx", async () => "OK");
      const subscribe = (name: string) =>
        db.User.create({
          name,
          email: name + "@example.invalid",
          status: "active",
          notifications_settings: { all_community: enabled },
        });
      const member = await subscribe("approved-member");
      const admin = await subscribe("approved-admin");
      const outsider = await subscribe("community-only");
      const parent = await db.Community.create({
        ...client,
        domain_id: domain.id,
        user_id: user.id,
        name: "Approval audience",
        hostname: "approval-audience",
        access: db.Community.ACCESS_PUBLIC,
      });
      await parent.addCommunityUsers([member, admin, outsider]);
      await parent.addCommunityAdmin(outsider);
      const restricted = await db.Group.create({
        name: "Restricted approvals",
        community_id: parent.id,
        access: db.Group.ACCESS_CLOSED,
      });
      await restricted.addGroupUser(member);
      await restricted.addGroupAdmin(admin);
      const announce = async () => {
        const approved = await approvedIdea(restricted.id);
        const event = await processActivity("activity.post.new", {
          community_id: parent.id,
          group_id: restricted.id,
          post_id: approved.id,
        });
        return { approved, notices: await event.getAcActivities() };
      };
      for (const access of [
        db.Group.ACCESS_CLOSED,
        db.Group.ACCESS_SECRET,
        db.Group.ACCESS_OPEN_TO_COMMUNITY,
      ]) {
        await restricted.update({ access });
        const expected = [member.id, admin.id];
        if (access === db.Group.ACCESS_OPEN_TO_COMMUNITY)
          expected.push(outsider.id);
        assert.deepEqual(
          (await announce()).notices.map((row) => row.user_id).sort(),
          expected.sort(),
        );
      }
      await restricted.update({ access: db.Group.ACCESS_SECRET });
      const { approved, notices } = await announce();
      const notice = notices.find((row) => row.user_id === member.id);
      assert.ok(notice);
      const deliver = () =>
        completed((done) => delivery.process({ id: notice.id }, done));
      const start = jobs.length;
      await restricted.removeGroupUser(member);
      await deliver();
      assert.equal(jobs.length, start);
      await restricted.addGroupUser(member);
      await deliver();
      assert.partialDeepStrictEqual(jobs[start], {
        name: "send-one-email",
        data: { user: { id: member.id }, post: { id: approved.id } },
      });
      const payload = JSON.stringify(jobs[start].data);
      const sent: unknown[] = [];
      const sender = emailWorker(() => ({
        sendMail: async (message) => sent.push(message),
      }));
      const send = () =>
        completed((done) => sender.process(JSON.parse(payload), done));
      await send();
      assert.equal(sent.length, 1);
      await restricted.removeGroupUser(member);
      await send();
      assert.equal(sent.length, 1);
      await parent.update({ access: db.Community.ACCESS_SECRET });
      await restricted.update({ access: db.Group.ACCESS_PUBLIC });
      await send();
      assert.equal(sent.length, 2);
      await parent.removeCommunityUser(member);
      await send();
      assert.equal(sent.length, 2);
      await restricted.addGroupUser(member);
      const elsewhere = await db.Group.create({
        name: "Different permissions",
        community_id: parent.id,
        access: db.Group.ACCESS_CLOSED,
      });
      await approved.update({ group_id: elsewhere.id });
      await send();
      assert.equal(sent.length, 2);
    },
  );
  await ctx.test(
    "approval replays use current subscribers and email links even with missing or stale activity keys",
    async (t) => {
      const { renderEmail } =
        await import("../../src/services/engine/notifications/emails_utils.js");
      const { default: delivery } =
        await import("../../src/services/workers/notification_delivery.js");
      const { default: redis } =
        await import("../../src/services/utils/redisConnection.js");
      t.mock.method(redis, "setEx", async () => "OK");
      const current = await db.Community.create({
        ...client,
        user_id: user.id,
        domain_id: domain.id,
        name: "Current",
        hostname: "current",
        access: 0,
      });
      const target = await db.Group.create({
        name: "Current group",
        community_id: current.id,
        access: db.Group.ACCESS_PUBLIC,
      });
      const member = await db.User.create({
        name: "Group follower",
        status: "active",
        email: "group-follower@example.invalid",
        notifications_settings: { all_group: enabled },
      });
      const reader = await db.User.create({
        name: "Community follower",
        status: "active",
        email: "community-follower@example.invalid",
        notifications_settings: { all_community: enabled },
      });
      await target.addGroupUser(member);
      await current.addCommunityUser(reader);
      for (const location of [
        { group_id: null, community_id: null },
        { group_id: null, community_id: current.id },
        { group_id: group.id, community_id: community.id },
      ]) {
        const approved = await approvedIdea(target.id);
        const event = await db.AcActivity.create({
          ...location,
          domain_id: null,
          type: "activity.post.new",
          user_id: user.id,
          post_id: approved.id,
          status: "active",
          access: 0,
        });
        const replay = () =>
          completed((done) =>
            worker.process({ id: event.id, postApproval: true }, done),
          );
        await Promise.all([replay(), replay()]);
        const notices = await event.getAcActivities();
        assert.deepEqual(
          notices.map((row) => row.user_id).sort(),
          [member.id, reader.id].sort(),
        );
        const start = jobs.length;
        await completed((done) =>
          delivery.process({ id: notices[0].id }, done),
        );
        assert.partialDeepStrictEqual(jobs[start], {
          name: "send-one-email",
          data: {
            post: { id: approved.id },
            group: { id: target.id },
            community: { id: current.id, hostname: current.hostname },
            domain: { id: domain.id, domain_name: domain.domain_name },
          },
        });
        const mail = await renderEmail(
          JSON.parse(JSON.stringify(jobs[start].data)),
          {},
        );
        assert.ok(
          String(mail.html).includes(
            `https://${current.hostname}.${domain.domain_name}/post/${approved.id}`,
          ),
        );
      }
    },
  );
  for (const [kind, type] of [
    ["new replies", "activity.point.new"],
    ["point-only comments", "activity.point.comment.new"],
    ["standalone group comments", "activity.point.comment.new"],
    ["comments with only an activity group", "activity.point.comment.new"],
    ["quality votes", "activity.point.helpful.new"],
  ] as const) {
    await ctx.test(
      kind +
        " recheck private discussion access at selection, delivery and email send",
      async (t) => {
        const comment = type === "activity.point.comment.new";
        const quality = type === "activity.point.helpful.new";
        const { movePost } =
          await import("../../src/services/engine/posts/movePost.js");
        const { default: delivery } =
          await import("../../src/services/workers/notification_delivery.js");
        const { emailWorker } =
          await import("../../src/services/workers/email.js");
        const { default: redis } =
          await import("../../src/services/utils/redisConnection.js");
        t.mock.method(redis, "get", async () => null);
        t.mock.method(redis, "setEx", async () => "OK");
        const subscriber = await db.User.create({
          name: "Former contributor",
          status: "active",
          email: "reply-" + kind.replaceAll(" ", "-") + "@example.invalid",
          notifications_settings: {
            all_community: enabled,
            my_points: { method: 2, frequency: 2 },
            my_points_endorsements: enabled,
          },
        });
        await community.addCommunityUser(subscriber);
        t.after(async () => {
          await community.removeCommunityUser(subscriber);
        });
        const discussion = await db.Post.create({
          ...client,
          name: "Moved",
          description: "",
          group_id: group.id,
          user_id: user.id,
          status: "published",
          content_type: db.Post.CONTENT_IDEA,
        });
        const fields = {
          ...client,
          post_id: discussion.id,
          status: "published",
          value: 1,
        };
        await db.Point.create({
          ...fields,
          group_id: group.id,
          user_id: subscriber.id,
          content: "Former contributor",
        });
        const restricted = await db.Group.create({
          name: "Restricted replies",
          community_id: community.id,
          access: comment ? db.Group.ACCESS_SECRET : db.Group.ACCESS_CLOSED,
        });
        await db.sequelize.transaction((transaction) =>
          movePost(
            discussion,
            {
              group_id: restricted.id,
              community_id: community.id,
              domain_id: domain.id,
            },
            transaction,
          ),
        );
        const reply = await db.Point.create({
          ...fields,
          group_id: restricted.id,
          user_id: quality ? subscriber.id : user.id,
          content: "Confidential reply",
          ...(comment && { value: 0, content_type: db.Point.CONTENT_COMMENT }),
          ...(kind === "standalone group comments" && { post_id: null }),
          ...(kind === "comments with only an activity group" && {
            post_id: null,
            group_id: null,
          }),
        });
        const announce = () =>
          processActivity(type, {
            post_id: comment ? null : discussion.id,
            point_id: reply.id,
            group_id: restricted.id,
          });
        const before = jobs.length;
        assert.equal(await (await announce()).countAcActivities(), 0);
        assert.equal(jobs.length, before);
        await restricted.addGroupUser(subscriber);
        const notes = await (await announce()).getAcActivities();
        assert.deepEqual(
          notes.map((row) => [row.user_id, row.from_notification_setting]),
          [
            [
              subscriber.id,
              quality ? "my_points_endorsements" : "all_community",
            ],
          ],
        );
        const deliver = () =>
          completed((done) => delivery.process({ id: notes[0].id }, done));
        const start = jobs.length;
        await restricted.removeGroupUser(subscriber);
        await deliver();
        assert.equal(jobs.length, start);
        await restricted.addGroupUser(subscriber);
        await deliver();
        assert.partialDeepStrictEqual(jobs[start], {
          name: "send-one-email",
          data: { user: { id: subscriber.id }, point: { id: reply.id } },
        });
        const payload = JSON.stringify(jobs[start].data);
        const sent: unknown[] = [];
        const sender = emailWorker(() => ({
          sendMail: async (message) => sent.push(message),
        }));
        const send = () =>
          completed((done) => sender.process(JSON.parse(payload), done));
        await restricted.removeGroupUser(subscriber);
        await send();
        assert.equal(sent.length, 0);
        await restricted.addGroupAdmin(subscriber);
        await send();
        assert.equal(sent.length, 1);
      },
    );
  }
  await ctx.test(
    "subscriber delivery uses a rolling five-day login window",
    async (t) => {
      const original = owner.last_login_at;
      t.after(async () => {
        await owner.update({ last_login_at: original });
      });
      const cutoff = Date.now() - 5 * 24 * 60 * 60 * 1000;
      for (const [last_login_at, priority] of [
        [new Date(cutoff + 60_000), "medium"],
        [new Date(cutoff - 60_000), "low"],
        [null, "low"],
      ] as const) {
        await owner.update({ last_login_at });
        const activity = await processActivity("activity.post.new");
        const [notification] = await activity.getAcActivities();
        assert.equal(notification.user_id, owner.id);
        assert.partialDeepStrictEqual(jobs.at(-1), {
          name: "process-notification-delivery",
          data: { id: notification.id },
          priority,
        });
      }
    },
  );
  for (const stage of ["notification", "email"] as const) {
    await ctx.test(
      "moderating an announcement before " +
        stage +
        " delivery suppresses the queued message",
      async (t) => {
        const { default: delivery } =
          await import("../../src/services/workers/notification_delivery.js");
        const { emailWorker } =
          await import("../../src/services/workers/email.js");
        const { default: redis } =
          await import("../../src/services/utils/redisConnection.js");
        t.mock.method(redis, "setEx", async () => "OK");
        const story = await db.Point.create({
          ...client,
          group_id: group.id,
          post_id: post.id,
          user_id: user.id,
          content: "Announcement for subscribers",
          status: "published",
          content_type: db.Point.CONTENT_NEWS_STORY,
          value: 0,
        });
        const extra = { point_id: story.id, sub_type: "bulkOperation" };
        const type = "activity.point.newsStory.new";
        const quiet = await processActivity(type, {
          ...extra,
          context: { silentMode: true },
        });
        assert.equal((await quiet.getAcActivities()).length, 0);
        const activity = await processActivity(type, extra);
        const notices = await activity.getAcActivities();
        assert.deepEqual(
          notices.map((row) => row.user_id),
          [owner.id],
        );
        const deliver = () =>
          completed((done) => delivery.process({ id: notices[0].id }, done));
        const before = jobs.length;
        if (stage === "notification") {
          await story.update({ status: "blocked" });
          await deliver();
          assert.equal(jobs.length, before);
          // A report can still supply the blocked text to its moderators.
          const report = await db.AcNotification.create({
            user_id: owner.id,
            type: "notification.report.content",
            priority: 100,
          });
          await report.addAcActivity(activity);
          await completed((done) => delivery.process({ id: report.id }, done));
          assert.partialDeepStrictEqual(jobs[before], {
            name: "send-one-email",
            data: {
              isReportingContent: true,
              point: { id: story.id, content: story.content },
            },
          });
        } else {
          await deliver();
          assert.partialDeepStrictEqual(jobs[before], {
            name: "send-one-email",
            data: {
              template: "point_news_story",
              point: { id: story.id, content: story.content },
            },
          });
        }
        // Simulate BullMQ resuming with the serialized copy of the content.
        const payload = JSON.stringify(jobs[before].data);
        const sent: unknown[] = [];
        const sender = emailWorker(() => ({
          sendMail: async (message) => sent.push(message),
        }));
        const send = () =>
          completed((done) => sender.process(JSON.parse(payload), done));
        await send();
        assert.equal(sent.length, 1);
        if (stage === "email") {
          await story.update({ status: "blocked" });
          await send();
          assert.equal(sent.length, 1);
          await story.update({ status: "published", deleted: true });
          await send();
          assert.equal(sent.length, 1);
        }
      },
    );
  }
  await ctx.test(
    "a deleted reply stops pending comment delivery and further notifications",
    async (t) => {
      const { default: delivery } =
        await import("../../src/services/workers/notification_delivery.js");
      const { default: redis } =
        await import("../../src/services/utils/redisConnection.js");
      t.mock.method(redis, "setEx", async () => "OK");
      const comment = await db.Point.create({
        ...client,
        group_id: group.id,
        post_id: post.id,
        user_id: user.id,
        content_type: db.Point.CONTENT_COMMENT,
        content: "Reply to be removed",
        status: "published",
        value: 0,
      });
      const create = () =>
        processActivity("activity.point.comment.new", { point_id: comment.id });
      const activity = await create();
      const [note] = await activity.getAcActivities();
      assert.equal(note.user_id, owner.id);
      const deliver = () =>
        completed((done) => delivery.process({ id: note.id }, done));
      await deliver();
      assert.partialDeepStrictEqual(jobs.at(-1), {
        name: "send-one-email",
        data: { template: "point_comment", point: { id: comment.id } },
      });
      const before = jobs.length;
      await comment.update({ deleted: true });
      await deliver();
      assert.equal(jobs.length, before);
      const replayed = await create();
      assert.equal((await replayed.getAcActivities()).length, 0);
    },
  );
  await ctx.test(
    "overlapping subscriptions select one immediate email before queuing delivery",
    async (t) => {
      const { default: delivery } =
        await import("../../src/services/workers/notification_delivery.js");
      const { default: redis } =
        await import("../../src/services/utils/redisConnection.js");
      t.mock.method(redis, "setEx", async () => "OK");
      const original = owner.notifications_settings;
      t.after(async () => {
        await owner.update({ notifications_settings: original });
      });
      const browser = { method: 1, frequency: 0 };
      const digest = { method: 2, frequency: 2 };
      async function checkPost(
        communitySetting: AcNotificationSettingsDataItem,
        groupSetting: AcNotificationSettingsDataItem,
        expected: string,
        email: boolean,
      ) {
        await owner.update({
          notifications_settings: {
            all_community: communitySetting,
            all_group: groupSetting,
          },
        });
        const start = jobs.length;
        const activity = await processActivity("activity.post.new");
        const rows = await activity.getAcActivities();
        assert.equal(rows.length, 1);
        assert.equal(rows[0].user_id, owner.id);
        assert.equal(rows[0].from_notification_setting, expected);
        assert.equal(jobs.length, start + 1);
        assert.partialDeepStrictEqual(jobs[start], {
          name: "process-notification-delivery",
          data: { id: rows[0].id },
        });
        await completed((done) => delivery.process({ id: rows[0].id }, done));
        assert.equal(jobs.length, start + (email ? 2 : 1));
        if (email)
          assert.partialDeepStrictEqual(jobs[start + 1], {
            name: "send-one-email",
            data: { user: { id: owner.id }, template: "post_activity" },
          });
      }
      await checkPost(browser, enabled, "all_group", true);
      await checkPost(digest, enabled, "all_group", true);
      await checkPost(enabled, browser, "all_community", true);
      await checkPost(browser, digest, "all_community", false);
      await owner.update({
        notifications_settings: {
          my_posts: browser,
          my_points: digest,
          all_group: enabled,
        },
      });
      const reply = await processActivity("activity.point.new", {
        point_id: point.id,
      });
      const rows = await reply.getAcActivities();
      assert.deepEqual(
        rows.map((row) => row.from_notification_setting),
        ["all_group"],
      );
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
  for (const stage of ["selection", "delivery", "email"] as const) {
    await ctx.test(
      "ordinary post notifications recheck publication at " + stage,
      async (t) => {
        const { default: delivery } =
          await import("../../src/services/workers/notification_delivery.js");
        const { emailWorker } =
          await import("../../src/services/workers/email.js");
        const { default: redis } =
          await import("../../src/services/utils/redisConnection.js");
        t.mock.method(redis, "setEx", async () => "OK");
        const original = owner.notifications_settings;
        t.after(async () => {
          await owner.update({ notifications_settings: original });
        });
        await owner.update({
          notifications_settings: {
            all_community: { method: 2, frequency: 2 },
            all_group: enabled,
          },
        });
        const submission = await db.Post.create({
          ...client,
          group_id: group.id,
          user_id: user.id,
          name: "Awaiting review",
          description: "Private response",
          status: "published",
          content_type: db.Post.CONTENT_IDEA,
        });
        const create = () =>
          processActivity("activity.post.new", { post_id: submission.id });
        const hidden = [
          { status: "blocked" },
          { status: "published", deleted: true },
        ];
        if (stage === "selection") {
          for (const state of hidden) {
            await submission.update(state);
            const start = jobs.length;
            const activity = await create();
            assert.equal((await activity.getAcActivities()).length, 0);
            assert.equal(jobs.length, start);
          }
          return;
        }
        const activity = await create();
        const notices = await activity.getAcActivities();
        assert.deepEqual(
          notices.map((row) => [row.user_id, row.from_notification_setting]),
          [[owner.id, "all_group"]],
        );
        const deliver = (id: number) =>
          completed((done) => delivery.process({ id }, done));
        const start = jobs.length;
        const sent: unknown[] = [];
        const sender = emailWorker(() => ({
          sendMail: async (message) => sent.push(message),
        }));
        if (stage === "delivery") {
          for (const state of hidden) {
            await submission.update(state);
            await deliver(notices[0].id);
            assert.equal(jobs.length, start);
          }
          // The same content is still available to the moderator reviewing it.
          await submission.update({ status: "blocked", deleted: false });
          const report = await db.AcNotification.create({
            user_id: owner.id,
            type: "notification.report.content",
            priority: 100,
          });
          await report.addAcActivity(activity);
          await deliver(report.id);
          assert.partialDeepStrictEqual(jobs[start], {
            data: { isReportingContent: true },
          });
        } else {
          await deliver(notices[0].id);
        }
        assert.partialDeepStrictEqual(jobs[start], {
          name: "send-one-email",
          data: {
            template: "post_activity",
            post: { id: submission.id, description: submission.description },
          },
        });
        const serialized = JSON.stringify(jobs[start].data);
        const send = () =>
          completed((done) => sender.process(JSON.parse(serialized), done));
        await send();
        assert.equal(sent.length, 1);
        if (stage === "email") {
          for (const state of hidden) {
            await submission.update(state);
            await send();
            assert.equal(sent.length, 1);
          }
        }
      },
    );
  }

  for (const type of [
    "activity.post.status.change",
    "activity.point.new",
  ] as const) {
    await ctx.test(
      type + " cannot expose a blocked parent post to subscribers",
      async () => {
        const submission = await db.Post.create({
          ...client,
          group_id: group.id,
          user_id: user.id,
          name: "Private",
          description: "Hidden discussion",
          status: "blocked",
          content_type: db.Post.CONTENT_IDEA,
        });
        const reply = await db.Point.create({
          ...client,
          group_id: group.id,
          post_id: submission.id,
          user_id: user.id,
          value: 1,
          status: "published",
          content: "Reply",
        });
        await db.Endorsement.create({
          ...client,
          post_id: submission.id,
          user_id: owner.id,
          value: 1,
          status: "active",
        });
        const start = jobs.length;
        const activity = await processActivity(type, {
          post_id: submission.id,
          ...(type === "activity.point.new" && { point_id: reply.id }),
        });
        assert.equal((await activity.getAcActivities()).length, 0);
        assert.equal(jobs.length, start);
      },
    );
  }
  await ctx.test(
    "a status update checks a moved discussion's current group before selection, email queuing and sending",
    async () => {
      const { movePost } =
        await import("../../src/services/engine/posts/movePost.js");
      const { default: delivery } =
        await import("../../src/services/workers/notification_delivery.js");
      const { emailWorker } =
        await import("../../src/services/workers/email.js");
      const restricted = await db.Group.create({
        name: "Private discussion",
        access: db.Group.ACCESS_CLOSED,
        community_id: community.id,
      });
      const idea = await db.Post.create({
        ...client,
        group_id: group.id,
        user_id: user.id,
        content_type: db.Post.CONTENT_IDEA,
        status: "published",
        name: "Private title",
        description: "",
      });
      await db.Endorsement.create({
        ...client,
        post_id: idea.id,
        user_id: owner.id,
        value: 1,
        status: "active",
      });
      await db.sequelize.transaction((transaction) =>
        movePost(
          idea,
          {
            group_id: restricted.id,
            community_id: community.id,
            domain_id: domain.id,
          },
          transaction,
        ),
      );
      const change = await db.PostStatusChange.create({
        ...client,
        post_id: idea.id,
        user_id: user.id,
        status: "published",
        status_changed_to: "successful",
        content: "Private update",
      });
      const announce = () =>
        processActivity("activity.post.status.change", {
          post_id: idea.id,
          post_status_change_id: change.id,
          // Older activities can still mention the public group.
          group_id: group.id,
        });
      const count = jobs.length;
      assert.equal(await (await announce()).countAcActivities(), 0);
      assert.equal(jobs.length, count);
      await restricted.addGroupUser(owner);
      const notices = await (await announce()).getAcActivities();
      assert.deepEqual(
        notices.map((n) => n.user_id),
        [owner.id],
      );
      const deliver = () =>
        completed((done) => delivery.process({ id: notices[0].id }, done));
      const before = jobs.length;
      await restricted.update({ access: db.Group.ACCESS_SECRET });
      await restricted.removeGroupUser(owner);
      await deliver();
      assert.equal(jobs.length, before);
      await restricted.addGroupAdmin(owner);
      await deliver();
      assert.partialDeepStrictEqual(jobs[before], {
        name: "send-one-email",
        data: {
          template: "post_status_change",
          content: change.content,
          post: { id: idea.id },
        },
      });
      const payload = JSON.stringify(jobs[before].data);
      const sent: unknown[] = [];
      const sender = emailWorker(() => ({
        sendMail: async (message) => sent.push(message),
      }));
      const send = () =>
        completed((done) => sender.process(JSON.parse(payload), done));
      await restricted.removeGroupAdmin(owner);
      await send();
      assert.equal(sent.length, 0);
      await restricted.addGroupUser(owner);
      await send();
      assert.equal(sent.length, 1);
    },
  );
  for (const [type, contentType] of [
    ["activity.point.comment.new", db.Point.CONTENT_COMMENT],
    ["activity.point.newsStory.new", db.Point.CONTENT_NEWS_STORY],
  ] as const) {
    await ctx.test(
      type +
        " with only a point key links to its post and rejects hidden or reassigned parents",
      async (t) => {
        const { default: delivery } =
          await import("../../src/services/workers/notification_delivery.js");
        const { emailWorker } =
          await import("../../src/services/workers/email.js");
        const { default: redis } =
          await import("../../src/services/utils/redisConnection.js");
        t.mock.method(redis, "setEx", async () => "OK");
        const parent = await db.Post.create({
          ...client,
          group_id: group.id,
          user_id: user.id,
          name: "Old discussion",
          description: "",
          status: "published",
          content_type: 0,
        });
        const comment = await db.Point.create({
          ...client,
          group_id: group.id,
          post_id: parent.id,
          user_id: user.id,
          value: 0,
          status: "published",
          content_type: contentType,
          content: "Legacy reply",
        });
        const create = () =>
          processActivity(type, {
            point_id: comment.id,
            post_id: null,
          });
        const activity = await create();
        const [notice] = await activity.getAcActivities();
        assert.equal(notice.user_id, owner.id);
        const deliver = () =>
          completed((done) => delivery.process({ id: notice.id }, done));
        await deliver();
        const email = jobs.at(-1);
        assert.partialDeepStrictEqual(email, {
          name: "send-one-email",
          data: {
            post: null,
            point: { id: comment.id, Post: { id: parent.id } },
          },
        });
        const payload = JSON.stringify(email!.data);
        const { renderEmail } =
          await import("../../src/services/engine/notifications/emails_utils.js");
        const rendered = await renderEmail(JSON.parse(payload), {});
        for (const part of [rendered.text, rendered.html]) {
          assert.ok(
            String(part).includes(`/post/${parent.id}/news/${activity.id}`),
          );
          assert.ok(!String(part).includes(`/group/${group.id}/news/`));
        }
        const sent: unknown[] = [];
        const sender = emailWorker(() => ({
          sendMail: async (message) => sent.push(message),
        }));
        const send = () =>
          completed((done) => sender.process(JSON.parse(payload), done));
        await send();
        assert.equal(sent.length, 1);
        await comment.update({ post_id: post.id });
        await send();
        assert.equal(sent.length, 1);
        await comment.update({ post_id: parent.id });
        await parent.update({ status: "blocked" });
        await send();
        assert.equal(sent.length, 1);
        const count = jobs.length;
        await deliver();
        assert.equal(jobs.length, count);
        assert.equal((await (await create()).getAcActivities()).length, 0);
        assert.equal(jobs.length, count);
      },
    );
  }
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
