import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { HttpFixture } from "../backendHttp.js";
import { completed } from "../../src/utils/callback.js";
import { statusEntry } from "../../src/models/bulk_status_update.js";

interface Timeline {
  activities: { id: number; Post?: { id: number } }[];
  oldestProcessedActivityAt: string | null;
}

export async function checkFeeds({
  ctx,
  db,
  user,
  group: otherGroup,
  domain,
  request,
}: HttpFixture) {
  const community = await db.Community.create({
    name: "Public feed",
    hostname: "feeds",
    domain_id: domain.id,
    access: 0,
    user_id: user.id,
    ip_address: "127.0.0.1",
    user_agent: "Test",
  });
  const group = await db.Group.create({
    name: "Activity stream",
    user_id: user.id,
    community_id: community.id,
    access: 0,
    status: "active",
  });
  const author = {
    user_id: user.id,
    ip_address: "127.0.0.1",
    user_agent: "Test",
  };
  const input = {
    ...author,
    group_id: group.id,
    content_type: 0,
    name: "News",
    description: "Test post",
    status: "published",
  };
  const post = await db.Post.create(input);
  const other = await db.User.create({
    name: "Feed subscriber",
    status: "active",
  });
  const base = {
    user_id: user.id,
    domain_id: domain.id,
    community_id: community.id,
    group_id: group.id,
    post_id: post.id,
    access: db.AcActivity.ACCESS_PUBLIC,
    status: "active",
    type: "activity.post.new",
  };
  const old = await db.AcActivity.create({
    ...base,
    created_at: new Date("2024-01-01"),
  });
  const activity = await db.AcActivity.create({
    ...base,
    created_at: new Date("2024-01-02"),
  });
  const path = "/groups/" + group.id;
  const timeline = async (url: string) => {
    const response = await request(url);
    assert.equal(response.status, 200, url);
    return (await response.json()) as Timeline;
  };
  await ctx.test(
    "activity dates, feed replay and overlapping first page requests",
    async () => {
      const stream = await timeline(
        "/activities" + path + "?afterDate=2024-01-01",
      );
      assert.deepEqual(
        stream.activities.map((row) => row.id),
        [activity.id],
      );
      assert.equal(stream.activities[0].Post?.id, post.id);
      const url = "/news_feeds" + path;
      assert.equal((await request(url + ".invalid")).status, 400);
      const first = await Promise.all([timeline(url), timeline(url)]);
      const all = await timeline(url);
      for (const page of [...first, all]) {
        assert.deepEqual(
          page.activities.map((row) => row.id),
          [activity.id, old.id],
        );
        assert.equal(
          page.oldestProcessedActivityAt,
          old.created_at.toISOString(),
        );
      }
      const where = { user_id: user.id, group_id: group.id };
      assert.equal(await db.AcNewsFeedItem.count({ where }), 2);
      assert.equal(await db.AcNewsFeedProcessedRange.count({ where }), 1);
      const older = await timeline(url + "?beforeDate=2024-01-02");
      assert.deepEqual(
        older.activities.map((row) => row.id),
        [old.id],
      );
      assert.equal(await db.AcNewsFeedItem.count({ where }), 2);
      assert.deepEqual(await timeline(url + "?beforeDate=2023-12-01"), {
        activities: [],
        oldestProcessedActivityAt: null,
      });
      const newer = await db.AcActivity.create({
        ...base,
        created_at: new Date("2024-01-03"),
      });
      assert.deepEqual(
        (await timeline(url)).activities.map((row) => row.id),
        [newer.id],
      );
      await newer.update({ deleted: true });
      assert.deepEqual(
        (await timeline(url)).activities.map((row) => row.id),
        [activity.id, old.id],
      );
    },
  );

  await ctx.test(
    "a move reopens the destination interval for every viewer on refresh and pagination",
    async () => {
      const [source, destination] = await db.Group.bulkCreate(
        ["Source", "Destination"].map((name) => ({
          name,
          user_id: user.id,
          community_id: community.id,
          access: db.Group.ACCESS_PUBLIC,
        })),
      );
      const moved = await db.Post.create({ ...input, group_id: source.id });
      const existing = await db.Post.create({
        ...input,
        group_id: destination.id,
      });
      const incoming = await db.AcActivity.create({
        ...base,
        post_id: moved.id,
        group_id: source.id,
        created_at: new Date("2024-04-02"),
      });
      const [newest, oldest] = await db.AcActivity.bulkCreate(
        ["2024-04-03", "2024-04-01"].map((date) => ({
          ...base,
          post_id: existing.id,
          group_id: destination.id,
          created_at: new Date(date),
        })),
      );
      const url = "/news_feeds/groups/" + destination.id;
      const ids = async (path: string) =>
        (await timeline(path)).activities.map(({ id }) => id);
      assert.deepEqual(await ids(url), [newest.id, oldest.id]);
      const interval = {
        latest_activity_at: newest.created_at,
        oldest_activity_at: oldest.created_at,
      };
      const otherViewer = await db.AcNewsFeedProcessedRange.create({
        ...interval,
        user_id: other.id,
        group_id: destination.id,
      });
      const unrelated = await db.AcNewsFeedProcessedRange.create({
        ...interval,
        user_id: other.id,
        group_id: group.id,
      });
      const older = await db.AcNewsFeedProcessedRange.create({
        latest_activity_at: new Date("2022-01-02"),
        oldest_activity_at: new Date("2022-01-01"),
        user_id: other.id,
        group_id: destination.id,
      });
      const move = "/posts/" + moved.id + "/" + destination.id + "/move";
      assert.equal((await request(move, "PUT")).status, 200);
      assert.equal(
        await db.AcNewsFeedProcessedRange.findByPk(otherViewer.id),
        null,
      );
      assert.ok(await db.AcNewsFeedProcessedRange.findByPk(unrelated.id));
      assert.ok(await db.AcNewsFeedProcessedRange.findByPk(older.id));
      assert.deepEqual(await ids(url), [newest.id, incoming.id, oldest.id]);
      assert.deepEqual(await ids(url + "?beforeDate=2024-04-03"), [
        incoming.id,
        oldest.id,
      ]);
      assert.deepEqual(await ids(url), [newest.id, incoming.id, oldest.id]);
    },
  );

  await ctx.test(
    "bulk moves invalidate only the matching destination and timestamp pairs, including parent feeds",
    async () => {
      const { processBulkStatusUpdate } =
        await import("../../src/services/workers/bulk_status_update.js");
      const [source, left, right] = await db.Group.bulkCreate(
        ["Original", "Left", "Right"].map((name) => ({
          name,
          user_id: user.id,
          community_id: community.id,
          access: db.Group.ACCESS_PUBLIC,
        })),
      );
      const [first, second] = await db.Post.bulkCreate(
        ["First", "Second"].map((name) => ({
          ...input,
          name,
          group_id: source.id,
        })),
      );
      const dates = [new Date("2023-03-01"), new Date("2023-03-04")];
      await db.AcActivity.bulkCreate(
        [first, second].map((post, index) => ({
          ...base,
          group_id: source.id,
          post_id: post.id,
          created_at: dates[index],
        })),
      );
      const interval = (date: Date) => ({
        user_id: other.id,
        latest_activity_at: date,
        oldest_activity_at: date,
      });
      const saved = await db.AcNewsFeedProcessedRange.bulkCreate([
        { ...interval(dates[0]), group_id: left.id },
        { ...interval(dates[1]), group_id: right.id },
        { ...interval(dates[0]), community_id: community.id },
        { ...interval(dates[1]), domain_id: domain.id },
        { ...interval(dates[1]), group_id: left.id },
        { ...interval(dates[0]), group_id: right.id },
        { ...interval(new Date("2023-03-02")), community_id: community.id },
      ]);
      const update = await db.BulkStatusUpdate.create({
        name: "Two destinations",
        user_id: user.id,
        community_id: community.id,
        config: {
          groups: [
            {
              id: source.id,
              name: source.name,
              posts: [
                { ...statusEntry(first), moveToGroupId: left.id },
                { ...statusEntry(second), moveToGroupId: right.id },
              ],
            },
          ],
        },
      });
      const run = () =>
        processBulkStatusUpdate({ bulkStatusUpdateId: update.id });
      const where = { id: saved.map((r) => r.id) };
      const hook = "failMoveCompletion";
      db.BulkStatusUpdate.addHook("beforeUpdate", hook, async (_, options) => {
        // Marking the update sent is the last step, after all range changes.
        assert.equal(
          await db.AcNewsFeedProcessedRange.count({
            where,
            transaction: options.transaction,
          }),
          3,
        );
        throw new Error("Simulated completion failure");
      });
      try {
        await assert.rejects(run(), /Simulated completion failure/);
      } finally {
        db.BulkStatusUpdate.removeHook("beforeUpdate", hook);
      }
      assert.equal(
        await db.AcNewsFeedProcessedRange.count({ where }),
        saved.length,
      );
      assert.equal((await first.reload()).group_id, source.id);
      await run();
      const remaining = await db.AcNewsFeedProcessedRange.findAll({
        attributes: ["id"],
        where,
        order: [["id", "asc"]],
      });
      assert.deepEqual(
        remaining.map((r) => r.id),
        saved.slice(4).map((r) => r.id),
      );
    },
  );

  await ctx.test(
    "a private bulk move invalidates saved group items and stale rows cannot replay moved content",
    async () => {
      const { processBulkStatusUpdate } =
        await import("../../src/services/workers/bulk_status_update.js");
      const [source, destination] = await db.Group.bulkCreate(
        [db.Group.ACCESS_PUBLIC, db.Group.ACCESS_SECRET].map((access) => ({
          name: "Move feed " + access,
          user_id: other.id,
          community_id: community.id,
          access,
        })),
      );
      const moved = await db.Post.create({
        ...input,
        user_id: other.id,
        group_id: source.id,
      });
      const remaining = await db.Post.create({ ...input, group_id: source.id });
      const visible = await db.AcActivity.create({
        ...base,
        group_id: source.id,
        post_id: remaining.id,
        created_at: new Date("2024-01-01"),
      });
      const event = await db.AcActivity.create({
        ...base,
        user_id: other.id,
        group_id: source.id,
        post_id: moved.id,
        created_at: new Date("2024-01-02"),
      });
      const url = "/news_feeds/groups/" + source.id;
      assert.deepEqual(
        (await timeline(url)).activities.map((row) => row.id),
        [event.id, visible.id],
      );
      const key = {
        user_id: user.id,
        group_id: source.id,
        ac_activity_id: event.id,
      };
      assert.equal(await db.AcNewsFeedItem.count({ where: key }), 1);
      const update = await db.BulkStatusUpdate.create({
        name: "Private destination",
        community_id: community.id,
        user_id: user.id,
        config: {
          groups: [
            {
              id: source.id,
              name: source.name,
              posts: [{ ...statusEntry(moved), moveToGroupId: destination.id }],
            },
          ],
        },
      });
      // Commit the move after reading the page IDs, before loading content.
      const hook = "moveAfterFeedSelection";
      db.AcNewsFeedItem.addHook("afterFind", hook, async () => {
        await processBulkStatusUpdate({ bulkStatusUpdateId: update.id });
        await moved.update({ description: "Private content after move" });
      });
      try {
        assert.deepEqual(
          (await timeline(url)).activities.map((row) => row.id),
          [visible.id],
        );
      } finally {
        db.AcNewsFeedItem.removeHook("afterFind", hook);
      }
      assert.equal((await event.reload()).group_id, destination.id);
      assert.equal(await db.AcNewsFeedItem.count({ where: key }), 0);
      // Simulate a legacy row or a late save that raced the move.
      await db.AcNewsFeedItem.create({
        ...key,
        type: "newsFeed.dynamic.recommendation",
        latest_activity_at: event.created_at,
      });
      assert.deepEqual(
        (await timeline(url)).activities.map((row) => row.id),
        [visible.id],
      );
    },
  );
  await ctx.test(
    "saved feed pages exclude invisible activities before the limit and resume inside an interval",
    async () => {
      const hidden = await db.Group.create({
        name: "Hidden replies",
        user_id: other.id,
        community_id: community.id,
        access: db.Group.ACCESS_CLOSED,
      });
      const key = { user_id: user.id, community_id: community.id };
      const rows = await db.AcActivity.bulkCreate(
        Array.from({ length: 31 }, (_, i) => ({
          ...base,
          user_id: other.id,
          type: "activity.post.endorsement",
          created_at: new Date(Date.UTC(2030, 0, 1, 0, 0, i)),
          group_id: i >= 22 && i % 3 === 0 ? hidden.id : group.id,
          deleted: i >= 22 && i % 3 === 1,
          status: i >= 22 && i % 3 === 2 ? "inactive" : "active",
        })),
      );
      await db.AcNewsFeedProcessedRange.create({
        ...key,
        latest_activity_at: rows.at(-1)!.created_at,
        oldest_activity_at: rows[0].created_at,
      });
      await db.AcNewsFeedItem.bulkCreate(
        rows.map((row) => ({
          ...key,
          type: "newsFeed.from.notification.should",
          latest_activity_at: row.created_at,
          ac_activity_id: row.id,
        })),
      );
      const url = "/news_feeds/communities/" + community.id;
      const first = await timeline(url);
      const expected = rows
        .slice(0, 22)
        .reverse()
        .map((row) => row.id);
      assert.deepEqual(
        first.activities.map((row) => row.id),
        expected.slice(0, 20),
      );
      const second = await timeline(
        url + "?beforeDate=" + first.oldestProcessedActivityAt,
      );
      assert.deepEqual(
        second.activities.map((row) => row.id),
        expected.slice(20),
      );
      assert.equal(
        second.oldestProcessedActivityAt,
        rows[0].created_at.toISOString(),
      );
      // If the entire selection disappears between queries, the remaining
      // visible rows are still part of this processed interval.
      const hook = "hideSelectedPage";
      db.AcNewsFeedItem.addHook("afterFind", hook, async () => {
        await db.AcActivity.update(
          { status: "inactive" },
          { where: { id: expected.slice(0, 20) } },
        );
      });
      try {
        assert.deepEqual(
          (await timeline(url)).activities.map((row) => row.id),
          expected.slice(20),
        );
      } finally {
        db.AcNewsFeedItem.removeHook("afterFind", hook);
      }
    },
  );
  for (const source of ["saved", "fresh"]) {
    await ctx.test(
      source +
        " feed items sharing a timestamp across three pages appear exactly once",
      async () => {
        const owner = await db.Group.create({
          name: "Timestamp boundary",
          community_id: community.id,
          user_id: user.id,
          access: 0,
        });
        const post = await db.Post.create({ ...input, group_id: owner.id });
        const key = { user_id: user.id, group_id: owner.id };
        const at = new Date("2025-05-05T05:05:05.789Z");
        const rows = await db.AcActivity.bulkCreate(
          Array.from({ length: 45 }, () => ({
            ...base,
            group_id: owner.id,
            post_id: post.id,
            created_at: at,
            type:
              source === "saved"
                ? "activity.post.endorsement"
                : "activity.post.new",
          })),
        );
        if (source === "saved") {
          await db.AcNewsFeedProcessedRange.create({
            ...key,
            oldest_activity_at: at,
            latest_activity_at: at,
          });
          await db.AcNewsFeedItem.bulkCreate(
            rows.map(({ id }) => ({
              ...key,
              ac_activity_id: id,
              latest_activity_at: at,
              type: "newsFeed.from.notification.should",
            })),
          );
        }
        const url = "/news_feeds/groups/" + owner.id;
        const expected = rows.map(({ id }) => id).reverse();
        let next = url;
        for (let offset = 0; offset < expected.length; offset += 20) {
          const result = await timeline(next);
          assert.deepEqual(
            result.activities.map(({ id }) => id),
            expected.slice(offset, offset + 20),
          );
          assert.ok(result.oldestProcessedActivityAt);
          next = url + "?beforeDate=" + result.oldestProcessedActivityAt;
        }
        assert.deepEqual((await timeline(next)).activities, []);
        assert.deepEqual(
          (await timeline(url + "?beforeDate=" + at.toISOString())).activities,
          [],
        );
        assert.deepEqual(
          (await timeline(url)).activities.map(({ id }) => id),
          expected.slice(0, 20),
        );
      },
    );
  }
  await ctx.test(
    "a fresh page and its saved continuation do not repeat recommendations",
    async () => {
      const group = await db.Group.create({
        name: "Mixed news",
        community_id: community.id,
        user_id: user.id,
        access: 0,
      });
      const post = await db.Post.create({ ...input, group_id: group.id });
      const rows = await db.AcActivity.bulkCreate(
        Array.from({ length: 24 }, (_, i) => ({
          ...base,
          group_id: group.id,
          post_id: post.id,
          type:
            i === 0 || i === 23
              ? "activity.post.new"
              : "activity.post.endorsement",
          created_at: new Date(Date.UTC(2024, 2, 1, 0, 0, i)),
        })),
      );
      await db.AcNewsFeedItem.bulkCreate(
        rows.slice(1, -1).map((row) => ({
          group_id: group.id,
          user_id: user.id,
          type: "newsFeed.from.notification.recommendation",
          ac_activity_id: row.id,
          latest_activity_at: row.created_at,
        })),
      );
      const url = "/news_feeds/groups/" + group.id;
      const first = await timeline(url);
      const next = await timeline(
        url + "?beforeDate=" + first.oldestProcessedActivityAt,
      );
      assert.equal(first.activities.length, 20);
      assert.deepEqual(
        [...first.activities, ...next.activities].map(({ id }) => id),
        rows.map(({ id }) => id).reverse(),
      );
    },
  );
  const listNotifications = async (query = "") => {
    const response = await request("/notifications" + query);
    assert.equal(response.status, 200);
    return (await response.json()) as {
      notifications: { id: number; AcActivities: { id: number }[] }[];
      unViewedCount: number;
    };
  };
  await ctx.test(
    "notification pages and view updates are scoped to the recipient",
    async () => {
      const make = async (user_id: number) => {
        const row = await db.AcNotification.create({
          user_id,
          priority: 1,
          type: "notification.post.new",
        });
        await row.addAcActivity(activity);
        return row;
      };
      const mine = await make(user.id);
      const theirs = await make(other.id);
      const first = await listNotifications();
      assert.equal(
        first.notifications.find((item) => item.id === mine.id)?.AcActivities[0]
          .id,
        activity.id,
      );
      assert.ok(!first.notifications.some((item) => item.id === theirs.id));
      assert.equal(
        (await listNotifications("?beforeDate=2000-01-01")).notifications
          .length,
        0,
      );
      const ids = [mine.id, theirs.id];
      const response = await request("/notifications/setIdsViewed", "PUT", {
        viewedIds: ids,
      });
      assert.deepEqual(await response.json(), {
        viewedIds: ids,
        unViewedCount: first.unViewedCount - 1,
      });
      assert.equal((await mine.reload()).viewed, true);
      assert.equal(
        (await request("/notifications/markAllViewed", "PUT", {})).status,
        200,
      );
      assert.equal((await listNotifications()).unViewedCount, 0);
      assert.equal((await theirs.reload()).viewed, false);
    },
  );

  await ctx.test(
    "notification pages recheck post and reply access after a private move, including mixed notifications",
    async () => {
      const { movePost } =
        await import("../../src/services/engine/posts/movePost.js");
      const destination = await db.Community.create({
        ...author,
        name: "Hidden destination",
        hostname: "hidden-notice",
        access: 0,
        user_id: other.id,
        domain_id: domain.id,
      });
      const secret = await db.Group.create({
        name: "Secret group",
        community_id: destination.id,
        user_id: other.id,
        access: db.Group.ACCESS_SECRET,
      });
      await destination.addCommunityUser(user);
      const moved = await db.Post.create({
        ...input,
        user_id: other.id,
        name: "Moved discussion",
      });
      const reply = await db.Point.create({
        ...author,
        status: "published",
        user_id: other.id,
        group_id: group.id,
        post_id: moved.id,
        value: 1,
        content: "Original reply",
      });
      const [postEvent, replyEvent] = await db.AcActivity.bulkCreate([
        { ...base, user_id: other.id, post_id: moved.id },
        {
          ...base,
          user_id: other.id,
          type: "activity.point.new",
          point_id: reply.id,
          post_id: null,
        },
      ]);
      const baseline = (await listNotifications()).unViewedCount;
      const inputNotice = {
        user_id: user.id,
        type: "notification.point.new",
        priority: 1,
      };
      const mixed = await db.AcNotification.create(inputNotice);
      await mixed.addAcActivities([activity.id, replyEvent.id]);
      const notice = await db.AcNotification.create({
        ...inputNotice,
        type: "notification.post.new",
      });
      await notice.addAcActivity(postEvent);
      const activities = (
        page: Awaited<ReturnType<typeof listNotifications>>,
      ) =>
        page.notifications
          .find((row) => row.id === mixed.id)
          ?.AcActivities.map((event) => event.id);
      const initial = await listNotifications();
      assert.deepEqual(activities(initial), [replyEvent.id, activity.id]);
      assert.equal(initial.unViewedCount, baseline + 2);
      await db.sequelize.transaction((transaction) =>
        movePost(
          moved,
          {
            group_id: secret.id,
            community_id: destination.id,
            domain_id: domain.id,
          },
          transaction,
        ),
      );
      await reply.update({ content: "Private reply edit" });
      const hidden = async () => {
        const page = await listNotifications();
        assert.doesNotMatch(
          JSON.stringify(page),
          /Private reply edit|Moved discussion|Secret group|Hidden destination/,
        );
        assert.deepEqual(activities(page), [activity.id]);
        assert.equal(
          page.notifications.some((row) => row.id === notice.id),
          false,
        );
        assert.equal(page.unViewedCount, baseline + 1);
      };
      await hidden();
      await secret.addGroupUser(user);
      assert.match(
        JSON.stringify(await listNotifications()),
        /Private reply edit/,
      );
      await secret.removeGroupUser(user);
      await secret.update({ access: db.Group.ACCESS_CLOSED });
      await hidden();
      await secret.addGroupAdmin(user);
      assert.deepEqual(activities(await listNotifications()), [
        replyEvent.id,
        activity.id,
      ]);
      // Access can change after pagination has selected the notification IDs.
      const hook = "revoke-during-notification-page";
      db.AcNotification.addHook("afterFind", hook, async () => {
        db.AcNotification.removeHook("afterFind", hook);
        await secret.removeGroupAdmin(user);
      });
      try {
        await hidden();
      } finally {
        db.AcNotification.removeHook("afterFind", hook);
      }
      // Older activity and reply keys can still point to the public source.
      await replyEvent.update({
        group_id: group.id,
        community_id: community.id,
      });
      await reply.update({ group_id: group.id });
      const newer = await db.AcNotification.bulkCreate(
        Array.from({ length: 20 }, () => inputNotice),
      );
      for (const row of newer) await row.addAcActivity(replyEvent);
      await hidden();
      const mark = await request("/notifications/setIdsViewed", "PUT", {
        viewedIds: [mixed.id],
      });
      assert.equal(mark.status, 200);
      assert.equal(
        ((await mark.json()) as { unViewedCount: number }).unViewedCount,
        baseline,
      );
    },
  );

  await ctx.test(
    "standalone stories follow community access while invitations remain visible",
    async () => {
      const closed = await db.Community.create({
        ...author,
        name: "Closed community",
        hostname: "closed-news-notice",
        access: db.Community.ACCESS_CLOSED,
        user_id: other.id,
        domain_id: domain.id,
      });
      const news = await db.Group.create({
        name: "Community news",
        community_id: closed.id,
        user_id: other.id,
        access: db.Group.ACCESS_OPEN_TO_COMMUNITY,
      });
      const story = await db.Point.create({
        ...author,
        status: "published",
        user_id: other.id,
        group_id: news.id,
        value: 0,
        content: "Community bulletin",
      });
      const location = {
        ...base,
        post_id: null,
        community_id: closed.id,
        group_id: news.id,
      };
      const [invite, announcement] = await db.AcActivity.bulkCreate([
        { ...location, type: "activity.user.invite" },
        {
          ...location,
          type: "activity.point.newsStory.new",
          point_id: story.id,
        },
      ]);
      const notice = await db.AcNotification.create({
        user_id: user.id,
        priority: 1,
        type: "notification.user.invite",
      });
      await notice.addAcActivity(invite);
      const bulletin = await db.AcNotification.create({
        user_id: user.id,
        priority: 1,
        type: "notification.point.newsStory.new",
      });
      await bulletin.addAcActivity(announcement);
      // An unrelated public post on an old activity cannot grant access
      // to a standalone story in a different group.
      const conflicting = await db.AcActivity.create({
        ...base,
        type: "activity.point.comment.new",
        point_id: story.id,
      });
      await bulletin.addAcActivity(conflicting);
      const check = async (visible: boolean) => {
        const page = await listNotifications();
        assert.ok(page.notifications.some((item) => item.id === notice.id));
        assert.deepEqual(
          page.notifications
            .find((item) => item.id === bulletin.id)
            ?.AcActivities.map((item) => item.id),
          visible ? [announcement.id] : undefined,
        );
        assert.equal(JSON.stringify(page).includes(story.content), visible);
      };
      await check(false);
      await closed.addCommunityUser(user);
      await check(true);
      await closed.removeCommunityUser(user);
      await check(false);
      await closed.addCommunityAdmin(user);
      await check(true);
      await story.update({ status: "blocked" });
      await check(false);
    },
  );
  await ctx.test(
    "one notification activity can reach two recipients and survive retries",
    async () => {
      const { default: worker } =
        await import("../../src/services/workers/notification_news_feed.js");
      const event = await db.AcActivity.create({
        ...base,
        created_at: new Date("2024-01-04"),
      });
      for (const recipient of [user, other]) {
        const notification = await db.AcNotification.create({
          user_id: recipient.id,
          priority: 1,
          type: "notification.post.new",
        });
        await notification.addAcActivity(event.id);
        const run = () =>
          completed((done) =>
            worker.process({ id: notification.id }, (error) => done(error)),
          );
        await Promise.all([run(), run()]);
        await run();
        const rows = await db.AcNewsFeedItem.findAll({
          where: { user_id: recipient.id, ac_activity_id: event.id },
        });
        assert.equal(rows.length, 1);
        assert.equal(rows[0].ac_notification_id, notification.id);
      }
    },
  );

  const second = await db.Post.create({
    ...input,
    name: "Removed name",
    description: "Original private text",
  });
  await db.PostRevision.create({
    post_id: second.id,
    user_id: other.id,
    name: second.name,
    description: second.description,
  });
  await second.update({
    name: "Freshwater",
    description: "New public description",
  });
  await ctx.test(
    "guest search keeps revision history private after a post edit",
    async () => {
      const result = await request(
        path + "/search/freshwater",
        "GET",
        undefined,
        false,
      );
      assert.equal(result.status, 200);
      const { posts } = (await result.json()) as {
        posts: { id: number; name: string; description: string }[];
      };
      assert.equal(posts.length, 1);
      assert.equal(posts[0].id, second.id);
      assert.equal(posts[0].name, second.name);
      assert.equal(posts[0].description, second.description);
      assert.ok(!("PostRevisions" in posts[0]));
      assert.doesNotMatch(
        JSON.stringify(posts),
        /Removed name|Original private text/,
      );
      assert.equal((await second.getPostRevisions())[0].name, "Removed name");
    },
  );
  await ctx.test(
    "recommendations preserve service order, filter other groups and cache by viewer",
    async (t) => {
      const unrelated = await db.Post.create({
        ...input,
        name: "Unrelated",
        group_id: otherGroup.id,
      });
      let calls = 0;
      const server = createServer((req, res) => {
        calls++;
        req.resume();
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify([
            String(second.id),
            String(unrelated.id),
            String(post.id),
          ]),
        );
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      t.after(async () => {
        delete process.env.AC_ANALYTICS_BASE_URL;
        delete process.env.AC_ANALYTICS_CLUSTER_ID;
        server.close();
        await once(server, "close");
      });
      process.env.AC_ANALYTICS_BASE_URL =
        "http://127.0.0.1:" + address.port + "/";
      process.env.AC_ANALYTICS_CLUSTER_ID = "test";
      assert.equal(
        (
          await request(
            "/recommendations/groups/" +
              otherGroup.id +
              "/getPostRecommendations",
            "PUT",
            {},
            false,
          )
        ).status,
        401,
      );
      const base = "/recommendations" + path;
      const response = await request(base, "GET", undefined, false);
      assert.equal(response.status, 200);
      const list = (await response.json()) as { id: number }[];
      assert.deepEqual(
        list.map((r) => r.id).sort(),
        [post.id, second.id].sort(),
      );
      assert.ok(list.every((row) => !("PostRevisions" in row)));
      assert.doesNotMatch(
        JSON.stringify(list),
        /Removed name|Original private text/,
      );
      const light = async (session = true) => {
        const res = await request(
          base + "/getPostRecommendations",
          "PUT",
          {},
          session,
        );
        assert.equal(res.status, 200);
        const body = (await res.json()) as {
          recommendations: { id: number }[];
        };
        return body.recommendations.map((item) => item.id);
      };
      const ids = [second.id, post.id];
      assert.deepEqual(await light(), ids);
      assert.deepEqual(await light(), ids);
      assert.equal(calls, 2);
      assert.deepEqual(await light(false), ids);
      assert.equal(calls, 3);
    },
  );
}
