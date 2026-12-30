import assert from "node:assert/strict";
import _ from "lodash";
import type { Transaction } from "sequelize";
import type { HttpFixture } from "../backendHttp.js";
import { completed } from "../../src/utils/callback.js";
import { deletionFixture } from "../workers/deletion.js";
import { overlap, waitForBlock } from "../workers/overlap.js";

export async function checkFeedRanges(fixture: HttpFixture) {
  const { ctx, db, request, user } = fixture;
  const { movePost } =
    await import("../../src/services/engine/posts/movePost.js");

  const tied = Array.from({ length: 23 }, () => 0);
  async function discussion(name: string, offsets = [1000, -1000]) {
    const {
      domain,
      community,
      group: source,
      post,
      activity,
      client,
      author,
    } = await deletionFixture(fixture, name);
    await activity.update({ deleted: true });
    await source.update({ access: db.Group.ACCESS_SECRET });
    const destination = await db.Group.create({
      name,
      community_id: community.id,
      user_id: user.id,
      access: db.Group.ACCESS_PUBLIC,
    });
    const target = {
      group_id: destination.id,
      community_id: community.id,
      domain_id: domain.id,
    };
    const existing = await db.Post.create({
      ...client,
      name,
      description: "",
      group_id: destination.id,
      user_id: user.id,
      status: "published",
      content_type: db.Post.CONTENT_IDEA,
    });
    const at = new Date("2025-06-01T12:00:00.456Z");
    const base = {
      ...target,
      user_id: user.id,
      type: "activity.post.new",
      access: db.AcActivity.ACCESS_PUBLIC,
      status: "active",
    };
    const rows = await db.AcActivity.bulkCreate(
      offsets.map((offset) => ({
        ...base,
        post_id: existing.id,
        created_at: new Date(at.getTime() + offset),
      })),
    );
    const incoming = await db.AcActivity.create({
      ...base,
      group_id: source.id,
      post_id: post.id,
      created_at: at,
    });
    const move = (transaction: Transaction) =>
      movePost(post, target, transaction);
    const paths = {
      groups: "/news_feeds/groups/" + destination.id,
      communities: "/news_feeds/communities/" + community.id,
      domains: "/news_feeds/domains/" + domain.id,
    };
    const page = async (scope: keyof typeof paths, before?: string) => {
      const response = await request(
        paths[scope] + (before ? "?beforeDate=" + before : ""),
      );
      assert.equal(response.status, 200);
      const result = (await response.json()) as {
        activities: { id: number }[];
        oldestProcessedActivityAt: string;
      };
      return {
        ids: result.activities.map(({ id }) => id),
        cursor: result.oldestProcessedActivityAt,
      };
    };
    return { page, rows, move, incoming, destination, at, author };
  }

  const direct = "newsFeed.from.notification.should";
  // Fail fast on a regression instead of allowing an unbounded HTTP request.
  function guardRangeSaves(t: HttpFixture["ctx"]) {
    const hook = "stop-repeating-range";
    let saves = 0;
    db.AcNewsFeedProcessedRange.addHook("beforeCreate", hook, () => {
      if (++saves > 3) throw new Error("Repeated the same feed interval");
    });
    t.after(() => {
      db.AcNewsFeedProcessedRange.removeHook("beforeCreate", hook);
    });
    return () => saves;
  }

  for (const notification of [false, true]) {
    const kind = notification ? "notification" : "recommendation";
    await ctx.test(
      "an exclusive refresh skips a " + kind + " within the cursor millisecond",
      async (t) => {
        const { destination, rows, page, at } = await discussion(
          "feed-after-" + kind,
          [0],
        );
        const key = { user_id: user.id, group_id: destination.id };
        if (notification) {
          await rows[0].update({ type: "activity.post.endorsement" });
          const item = await db.AcNewsFeedItem.create({
            ...key,
            type: direct,
            ac_activity_id: rows[0].id,
            latest_activity_at: at,
          });
          await db.sequelize.query(
            "UPDATE ac_news_feed_items SET latest_activity_at = latest_activity_at + interval '456 microseconds' WHERE id = $1",
            { bind: [item.id] },
          );
        } else {
          await db.sequelize.query(
            "UPDATE ac_activities SET created_at = created_at + interval '456 microseconds' WHERE id = $1",
            { bind: [rows[0].id] },
          );
        }
        const saves = guardRangeSaves(t);
        const after = async (date: Date) => {
          const response = await request(
            "/news_feeds/groups/" +
              destination.id +
              "?afterDate=" +
              date.toISOString(),
          );
          assert.equal(response.status, 200);
          const result = (await response.json()) as {
            activities: { id: number }[];
          };
          return result.activities.map(({ id }) => id);
        };
        assert.deepEqual(await after(at), []);
        assert.equal(saves(), 0);
        assert.deepEqual(await after(new Date(at.getTime() - 1)), [rows[0].id]);
        const first = await page("groups");
        assert.deepEqual(first, {
          ids: [rows[0].id],
          cursor: at.toISOString(),
        });
        assert.deepEqual(await after(at), []);
        assert.deepEqual(await page("groups"), first);
        assert.deepEqual((await page("groups", first.cursor)).ids, []);
        assert.equal(saves(), 1);
        assert.equal(
          await db.AcNewsFeedProcessedRange.count({ where: key }),
          1,
        );
        assert.equal(await db.AcNewsFeedItem.count({ where: key }), 1);
      },
    );

    await ctx.test(
      "sub-millisecond " + kind + " ties replay and page by activity ID",
      async (t) => {
        const { rows, page, at, destination } = await discussion(
          "feed-ties-" + kind,
          tied,
        );
        const ids = rows.map(({ id }) => id).reverse();
        // Lower IDs are later within the same millisecond. SQL timestamp
        // order alone disagrees with the cursor's activity ID order.
        await db.sequelize.query(
          "UPDATE ac_activities SET created_at = created_at + (1 + $1::int - id) * interval '1 microsecond' WHERE id = ANY($2)",
          { bind: [ids[0], ids] },
        );
        if (notification) {
          await db.AcActivity.update(
            { type: "activity.point.helpful.new" },
            { where: { id: ids } },
          );
          await db.AcNewsFeedItem.bulkCreate(
            ids.map((ac_activity_id) => ({
              user_id: user.id,
              group_id: destination.id,
              ac_activity_id,
              type: direct,
              latest_activity_at: at,
            })),
          );
          await db.sequelize.query(
            "UPDATE ac_news_feed_items SET latest_activity_at = latest_activity_at + (1 + $1::int - ac_activity_id) * interval '1 microsecond' WHERE ac_activity_id = ANY($2)",
            { bind: [ids[0], ids] },
          );
        }
        const saves = guardRangeSaves(t);
        const first = await page("groups");
        assert.deepEqual(first.ids, ids.slice(0, 20));
        assert.equal(first.cursor, at.toISOString() + "~" + ids[19]);
        // An older processed range may have kept sub-millisecond bounds.
        await db.sequelize.query(
          "UPDATE ac_news_feed_processed_ranges SET oldest_activity_at = oldest_activity_at + interval '500 microseconds', latest_activity_at = latest_activity_at + interval '500 microseconds' WHERE group_id = $1",
          { bind: [destination.id] },
        );
        const rest = await page("groups", first.cursor);
        assert.deepEqual(rest.ids, ids.slice(20));
        assert.equal(rest.cursor, at.toISOString());
        assert.deepEqual((await page("groups", rest.cursor)).ids, []);
        assert.deepEqual(await page("groups"), first);
        assert.equal(saves(), 1);
      },
    );
  }

  await ctx.test(
    "a move into the last processed millisecond reopens the range even during tie pagination",
    async () => {
      const { rows, page, incoming, move, destination } = await discussion(
        "feed-micro-move",
        tied,
      );
      const ids = rows.map(({ id }) => id).reverse();
      const first = await page("groups");
      await db.sequelize.query(
        "UPDATE ac_activities SET created_at = created_at + interval '999 microseconds' WHERE id = $1",
        { bind: [incoming.id] },
      );
      await db.sequelize.transaction(move);
      assert.equal(
        await db.AcNewsFeedProcessedRange.count({
          where: { group_id: destination.id },
        }),
        0,
      );
      assert.deepEqual((await page("groups", first.cursor)).ids, ids.slice(20));
      assert.equal(
        await db.AcNewsFeedItem.count({
          where: { group_id: destination.id, ac_activity_id: incoming.id },
        }),
        1,
      );
      assert.deepEqual((await page("groups")).ids, [
        incoming.id,
        ...ids.slice(0, 19),
      ]);
    },
  );

  for (const cached of [false, true]) {
    await ctx.test(
      cached
        ? "a feed replays its committed page after repeated selection conflicts"
        : "a feed whose candidates repeatedly disappear under lock stops retrying",
      async () => {
        const { page, rows, destination } = await discussion(
          "feed-retry-" + cached,
          cached ? [0, 1000] : [1000],
        );
        const newest = rows.at(-1)!;
        if (cached) {
          await newest.update({ deleted: true });
          assert.deepEqual((await page("groups")).ids, [rows[0].id]);
          await newest.update({ deleted: false });
        }
        const hook = "vanishing-feed-candidates";
        let attempts = 0;
        db.AcActivity.addHook("afterFind", hook, (result, options) => {
          if (options.transaction && Array.isArray(result)) {
            if (++attempts > 3)
              throw new Error("Did not stop retrying a stale selection");
            result.length = 0;
          }
        });
        try {
          assert.deepEqual(
            (await page("groups")).ids,
            cached ? [rows[0].id] : [],
          );
          assert.equal(attempts, 3);
          assert.equal(
            await db.AcNewsFeedProcessedRange.count({
              where: { group_id: destination.id },
            }),
            cached ? 1 : 0,
          );
        } finally {
          db.AcActivity.removeHook("afterFind", hook);
        }
        assert.deepEqual((await page("groups")).ids, [newest.id]);
      },
    );
  }

  for (const position of ["newer", "older", "only", "cached"] as const) {
    await ctx.test(
      "a moved endorsement outside the recommendation interval remains visible (" +
        position +
        ")",
      async () => {
        const offsets =
          position === "only" ? [] : [position === "older" ? 1000 : -1000];
        const { rows, incoming, move, page, destination, at } =
          await discussion("notice-" + position, offsets);
        await incoming.update({ type: "activity.post.endorsement" });
        const item = await db.AcNewsFeedItem.create({
          user_id: user.id,
          group_id: incoming.group_id,
          community_id: incoming.community_id,
          domain_id: incoming.domain_id,
          post_id: incoming.post_id,
          ac_activity_id: incoming.id,
          type: direct,
          latest_activity_at: at,
        });
        if (position === "cached")
          assert.deepEqual((await page("groups")).ids, [rows[0].id]);
        await db.sequelize.transaction(move);
        const first = await page("groups");
        const expected = [incoming.id];
        if (position === "older") expected.unshift(rows[0].id);
        if (position === "newer") expected.push(rows[0].id);
        assert.deepEqual(first.ids, expected);
        assert.deepEqual(await page("groups"), first);
        assert.deepEqual(
          (await page("groups", first.cursor)).ids,
          position === "cached" ? [rows[0].id] : [],
        );
        assert.equal((await item.reload()).group_id, destination.id);
        assert.equal(
          await db.AcNewsFeedItem.count({
            where: { ac_activity_id: incoming.id },
          }),
          1,
        );
      },
    );
  }

  await ctx.test(
    "direct-only pages honor visibility and paginate timestamp ties without recommendations",
    async () => {
      const { rows, incoming, page, destination, at, author } =
        await discussion("notice-ties", tied);
      const ids = rows.map((row) => row.id).reverse();
      await db.AcActivity.update(
        { type: "activity.point.helpful.new" },
        { where: { id: ids } },
      );
      const notice = {
        user_id: user.id,
        type: direct,
        latest_activity_at: at,
        group_id: destination.id,
      };
      // A stale item points at a different, private group. Neither this nor
      // another user's item can open a range for the viewer.
      await db.AcNewsFeedItem.bulkCreate([
        {
          ...notice,
          ac_activity_id: incoming.id,
          community_id: incoming.community_id,
        },
        { ...notice, ac_activity_id: ids[0], user_id: author.id },
        {
          ...notice,
          ac_activity_id: ids[1],
          type: "newsFeed.from.notification.recommendation",
        },
      ]);
      assert.deepEqual((await page("groups")).ids, []);
      assert.deepEqual((await page("communities")).ids, []);
      await db.AcNewsFeedItem.bulkCreate(
        [...ids, ids[0]].map((ac_activity_id) => ({
          ...notice,
          ac_activity_id,
        })),
      );
      const first = await page("groups");
      assert.deepEqual(first.ids, ids.slice(0, 20));
      assert.equal(first.cursor, at.toISOString() + "~" + ids[19]);
      const next = await page("groups", first.cursor);
      assert.deepEqual(next.ids, ids.slice(20));
      assert.deepEqual((await page("groups", next.cursor)).ids, []);
      assert.deepEqual(await page("groups"), first);
    },
  );

  await ctx.test(
    "an older direct item cannot mark unprocessed recommendations as seen",
    async () => {
      const { rows, incoming, move, page, at } = await discussion(
        "notice-floor",
        Array.from({ length: 23 }, (_, i) => i + 1),
      );
      await incoming.update({ type: "activity.post.endorsement" });
      await db.AcNewsFeedItem.create({
        user_id: user.id,
        group_id: incoming.group_id,
        post_id: incoming.post_id,
        ac_activity_id: incoming.id,
        type: direct,
        latest_activity_at: at,
      });
      const ids = rows.map((row) => row.id).reverse();
      await db.sequelize.transaction(move);
      const first = await page("groups");
      assert.deepEqual(first.ids, ids.slice(0, 20));
      const next = await page("groups", first.cursor);
      assert.deepEqual(next.ids, [...ids.slice(20), incoming.id]);
      assert.deepEqual((await page("groups", next.cursor)).ids, []);
    },
  );

  for (const kind of ["group", "community"] as const) {
    await ctx.test(
      "a " +
        kind +
        " transfer carries an endorsement notification without expanding a recommendation",
      async () => {
        const { default: worker } =
          await import("../../src/services/workers/notification_news_feed.js");
        const source = await deletionFixture(fixture, "direct-from-" + kind);
        const target = await deletionFixture(fixture, "direct-to-" + kind);
        const { activity, group, community, post, domain } = source;
        await activity.update({
          type: "activity.post.endorsement",
          user_id: user.id,
        });
        const notice = await db.AcNotification.create({
          user_id: user.id,
          priority: 1,
          type: "notification.post.endorsement",
        });
        await notice.addAcActivity(activity.id);
        const send = () =>
          completed((done) =>
            worker.process({ id: notice.id }, (error) => done(error)),
          );
        await send();
        const key = { ac_notification_id: notice.id };
        const item = await db.AcNewsFeedItem.findOne({
          where: key,
          rejectOnEmpty: true,
        });
        const recommendation = await db.AcNewsFeedItem.create({
          user_id: user.id,
          ac_activity_id: activity.id,
          group_id: group.id,
          type: "newsFeed.from.notification.recommendation",
          latest_activity_at: activity.created_at,
        });
        // Only a direct notification can put this endorsement into the interval.
        await db.AcActivity.bulkCreate(
          [-1000, 1000].map((delta) => ({
            user_id: user.id,
            post_id: target.post.id,
            group_id: target.group.id,
            community_id: target.community.id,
            domain_id: target.domain.id,
            type: "activity.post.new",
            status: "active",
            access: db.AcActivity.ACCESS_PUBLIC,
            created_at: new Date(activity.created_at.getTime() + delta),
          })),
        );
        const visible = async (path: string) => {
          const response = await request("/news_feeds/" + path);
          assert.equal(response.status, 200);
          const result = (await response.json()) as {
            activities: { id: number }[];
          };
          return result.activities.filter((row) => row.id === activity.id)
            .length;
        };
        const path =
          kind === "group"
            ? "communities/" + target.community.id
            : "domains/" + target.domain.id;
        assert.equal(await visible(path), 0);
        if (kind === "group") {
          const { moveGroupToCommunity } =
            await import("../../src/scripts/moveGroupToCommunity.js");
          await moveGroupToCommunity(db, [
            String(group.id),
            String(target.community.id),
          ]);
        } else {
          const { moveCommunityToDomain } =
            await import("../../src/scripts/moveCommunityToDomain.js");
          await moveCommunityToDomain(db, [
            String(community.id),
            String(target.domain.id),
          ]);
        }
        assert.equal(await visible(path), 1);
        assert.equal(await visible("domains/" + target.domain.id), 1);
        assert.equal(await visible("domains/" + domain.id), 0);
        assert.partialDeepStrictEqual((await item.reload()).toJSON(), {
          ...key,
          ac_activity_id: activity.id,
          post_id: post.id,
          group_id: group.id,
          community_id: kind === "group" ? target.community.id : community.id,
          domain_id: target.domain.id,
          deleted: false,
        });
        assert.partialDeepStrictEqual(
          (await recommendation.reload()).toJSON(),
          {
            group_id: group.id,
            community_id: null,
            domain_id: null,
            deleted: false,
          },
        );
        await send();
        assert.equal(await db.AcNewsFeedItem.count({ where: key }), 1);
      },
    );
    await ctx.test(
      "moving a " +
        kind +
        " reopens its destination feed for refresh and pagination",
      async () => {
        const source = await deletionFixture(fixture, "feed-transfer-" + kind);
        const target = await deletionFixture(fixture, "feed-target-" + kind);
        await target.activity.update({ deleted: true });
        const time = source.activity.created_at.getTime();
        const [newer, older] = await db.AcActivity.bulkCreate(
          [time + 1000, time - 1000].map((t) => ({
            created_at: new Date(t),
            status: "active",
            type: "activity.post.new",
            access: db.AcActivity.ACCESS_PUBLIC,
            user_id: user.id,
            group_id: target.group.id,
            community_id: target.community.id,
            domain_id: target.domain.id,
            post_id: target.post.id,
          })),
        );
        const url =
          kind === "group"
            ? "/news_feeds/communities/" + target.community.id
            : "/news_feeds/domains/" + target.domain.id;
        const ids = async (before?: Date) => {
          const response = await request(
            url + (before ? "?beforeDate=" + before.toISOString() : ""),
          );
          assert.equal(response.status, 200);
          const result = (await response.json()) as {
            activities: { id: number }[];
          };
          return result.activities.map(({ id }) => id);
        };
        assert.deepEqual(await ids(), [newer.id, older.id]);
        if (kind === "group") {
          const { moveGroupToCommunity } =
            await import("../../src/scripts/moveGroupToCommunity.js");
          await moveGroupToCommunity(db, [
            String(source.group.id),
            String(target.community.id),
          ]);
        } else {
          const { moveCommunityToDomain } =
            await import("../../src/scripts/moveCommunityToDomain.js");
          await moveCommunityToDomain(db, [
            String(source.community.id),
            String(target.domain.id),
          ]);
        }
        assert.deepEqual(await ids(), [newer.id, source.activity.id, older.id]);
        assert.deepEqual(await ids(newer.created_at), [
          source.activity.id,
          older.id,
        ]);
        assert.deepEqual(await ids(), [newer.id, source.activity.id, older.id]);
      },
    );
  }

  await ctx.test(
    "a moved notification keeps its community and post feeds without replaying in the original group",
    async () => {
      const { default: worker } =
        await import("../../src/services/workers/notification_news_feed.js");
      const { movePosts } = await import("../../src/scripts/movePosts.js");
      const { post, activity, community, group, domain } =
        await deletionFixture(fixture, "move-notification");
      const destination = await db.Group.create({
        name: "Next",
        community_id: community.id,
        access: db.Group.ACCESS_PUBLIC,
      });
      // Endorsements are never selected by the dynamic recommender.
      await activity.update({
        type: "activity.post.endorsement",
        user_id: user.id,
      });
      await db.AcActivity.bulkCreate(
        [-1000, 1000].map((delta) => ({
          created_at: new Date(activity.created_at.getTime() + delta),
          user_id: user.id,
          group_id: group.id,
          community_id: community.id,
          domain_id: domain.id,
          post_id: post.id,
          type: "activity.post.new",
          access: db.AcActivity.ACCESS_PUBLIC,
          status: "active",
        })),
      );
      const notice = await db.AcNotification.create({
        user_id: user.id,
        priority: 1,
        type: "notification.post.endorsement",
      });
      await notice.addAcActivity(activity.id);
      const send = () =>
        completed((done) =>
          worker.process({ id: notice.id }, (error) => done(error)),
        );
      await send();
      const item = await db.AcNewsFeedItem.findOne({
        where: { ac_notification_id: notice.id },
        rejectOnEmpty: true,
      });
      const visible = async (path: string) => {
        const response = await request("/news_feeds/" + path);
        assert.equal(response.status, 200);
        const page = (await response.json()) as {
          activities: { id: number }[];
        };
        return page.activities.filter((row) => row.id === activity.id).length;
      };
      const retained = ["posts/" + post.id, "communities/" + community.id];
      for (const path of [...retained, "groups/" + group.id])
        assert.equal(await visible(path), 1, path);
      await movePosts(db, [{ id: post.id, group_id: destination.id }], false);
      for (const path of retained) assert.equal(await visible(path), 1, path);
      assert.equal(await visible("groups/" + group.id), 0);
      assert.equal(await visible("groups/" + destination.id), 1);
      assert.partialDeepStrictEqual((await item.reload()).toJSON(), {
        group_id: destination.id,
        community_id: community.id,
        domain_id: domain.id,
        post_id: post.id,
        ac_notification_id: notice.id,
        deleted: false,
      });
      await send();
      assert.equal(
        await db.AcNewsFeedItem.count({
          where: { ac_notification_id: notice.id },
        }),
        1,
      );
    },
  );

  await ctx.test(
    "a direct notification loaded before a post move is saved under the current group",
    async () => {
      const { default: worker } =
        await import("../../src/services/workers/notification_news_feed.js");
      const { movePosts } = await import("../../src/scripts/movePosts.js");
      const { post, activity, community } = await deletionFixture(
        fixture,
        "late-notification",
      );
      const group = await db.Group.create({
        name: "Later",
        community_id: community.id,
        access: db.Group.ACCESS_PUBLIC,
      });
      await activity.update({ type: "activity.post.new" });
      const notice = await db.AcNotification.create({
        user_id: user.id,
        priority: 1,
        type: "notification.post.new",
      });
      await notice.addAcActivity(activity.id);
      // The same activity can already be cached independently of the notification.
      const cached = await db.AcNewsFeedItem.create({
        type: "newsFeed.dynamic.recommendation",
        user_id: user.id,
        community_id: community.id,
        ac_activity_id: activity.id,
        latest_activity_at: activity.created_at,
      });
      const hook = "moveBeforeFeedInsert";
      db.AcNotification.addHook("afterFind", hook, async () => {
        await movePosts(db, [{ id: post.id, group_id: group.id }], false);
      });
      try {
        await completed((done) =>
          worker.process({ id: notice.id }, (error) => done(error)),
        );
      } finally {
        db.AcNotification.removeHook("afterFind", hook);
      }
      const item = await db.AcNewsFeedItem.findOne({
        where: { ac_notification_id: notice.id },
        rejectOnEmpty: true,
      });
      assert.ok(await db.AcNewsFeedItem.findByPk(cached.id));
      assert.notEqual(item.id, cached.id);
      assert.equal(item.group_id, group.id);
      assert.equal(item.post_id, post.id);
    },
  );

  await ctx.test(
    "a two-way move waits for the destination feed before pruning saved items",
    async () => {
      const { movePosts } = await import("../../src/scripts/movePosts.js");
      const { lockFeedRanges } =
        await import("../../src/services/engine/news_feeds/feedRanges.js");
      const { incoming, rows, destination } = await discussion("feed-swap");
      const source = incoming.group_id;
      const left = incoming.post_id;
      const right = rows[0].post_id;
      assert.ok(source && left && right);
      const item = await db.AcNewsFeedItem.create({
        user_id: user.id,
        group_id: source,
        ac_activity_id: incoming.id,
        latest_activity_at: incoming.created_at,
        type: "newsFeed.dynamic.recommendation",
      });
      await overlap(
        db,
        (transaction) =>
          lockFeedRanges([{ group_id: source }], "save", transaction),
        () =>
          movePosts(
            db,
            [
              { id: left, group_id: destination.id },
              { id: right, group_id: source },
            ],
            false,
          ),
        async (transaction) => {
          const unlocked = await db.AcNewsFeedItem.findAll({
            where: { id: item.id },
            attributes: ["id"],
            lock: transaction.LOCK.NO_KEY_UPDATE,
            skipLocked: true,
            transaction,
          });
          assert.equal(unlocked.length, 1);
          await item.update({ deleted: true }, { transaction });
        },
      );
      assert.equal((await incoming.reload()).group_id, destination.id);
      assert.equal((await rows[0].reload()).group_id, source);
    },
  );

  async function recommendationCandidates(
    groupId: number,
    incoming: { community_id: number | null; domain_id: number | null },
    at: Date,
  ) {
    const author = await db.User.create({
      name: "Publisher",
      status: "active",
    });
    const posts = await db.Post.bulkCreate(
      Array.from({ length: 16 }, (_, i) => ({
        user_id: author.id,
        group_id: groupId,
        name: "Recommendation " + i,
        content_type: 0,
        status: "published",
        description: "",
        ip_address: "127.0.0.1",
        user_agent: "Test",
      })),
    );
    const events = await db.AcActivity.bulkCreate(
      posts.map(({ id }, i) => ({
        user_id: author.id,
        post_id: id,
        group_id: groupId,
        community_id: incoming.community_id,
        domain_id: incoming.domain_id,
        type: "activity.post.new",
        access: db.AcActivity.ACCESS_PUBLIC,
        status: "active",
        created_at: new Date(at.getTime() + i + 1),
      })),
    );
    return { author, posts, events };
  }

  for (const continuation of [false, true]) {
    await ctx.test(
      "concurrent " +
        (continuation ? "paginated requests" : "refreshes") +
        " reuse the first saved recommendations",
      async (t) => {
        const { page, at, destination, incoming } = await discussion(
          "feed-requests-" + continuation,
        );
        if (continuation) {
          const older = await page("groups", at.toISOString());
          assert.equal(older.ids.length, 1);
        }
        const { events } = await recommendationCandidates(
          destination.id,
          incoming,
          at,
        );
        const before = continuation
          ? new Date(at.getTime() + 500).toISOString()
          : undefined;
        let shuffles = 0;
        t.mock.method(_, "shuffle", (ids: number[]) => {
          const reverse = shuffles++ > 0;
          return [...ids].sort((a, b) => (reverse ? b - a : a - b));
        });
        let pending: ReturnType<typeof page> | undefined;
        const hook = "loadWhileSaving";
        db.AcNewsFeedProcessedRange.addHook(
          "afterCreate",
          hook,
          async (_, { transaction }) => {
            assert.ok(transaction);
            if (pending) return;
            pending = page("groups", before);
            await waitForBlock(db, transaction, pending);
          },
        );
        try {
          const first = await page("groups", before);
          assert.ok(pending);
          const second = await pending;
          assert.equal(shuffles, 1);
          assert.ok(first.ids.includes(events[0].id));
          assert.ok(!first.ids.includes(events[15].id));
          assert.deepEqual(second, first);
          assert.deepEqual(await page("groups", before), first);
          assert.equal(
            await db.AcNewsFeedProcessedRange.count({
              where: { group_id: destination.id, user_id: user.id },
            }),
            continuation ? 2 : 1,
          );
        } finally {
          db.AcNewsFeedProcessedRange.removeHook("afterCreate", hook);
          await pending;
        }
      },
    );
  }

  await ctx.test(
    "rebuilding a moved interval replaces only its obsolete dynamic recommendations",
    async (t) => {
      const { destination, at, page, move, incoming, rows } =
        await discussion("feed-regeneration");
      const { author, posts, events } = await recommendationCandidates(
        destination.id,
        incoming,
        at,
      );
      let reverse = false;
      t.mock.method(_, "shuffle", (ids: number[]) =>
        [...ids].sort((a, b) => (reverse ? b - a : a - b)),
      );
      const key = { user_id: user.id, group_id: destination.id };
      const dynamic = { ...key, type: "newsFeed.dynamic.recommendation" };
      const stale = {
        ...dynamic,
        ac_activity_id: events[1].id,
        latest_activity_at: events[1].created_at,
      };
      const outside = await db.AcNewsFeedItem.bulkCreate([
        { ...stale, user_id: author.id },
        { ...stale, group_id: fixture.group.id },
        {
          ...stale,
          latest_activity_at: new Date("2021-01-01"),
          ac_activity_id: events[2].id,
        },
      ]);
      const original = await page("groups");
      assert.deepEqual(original.ids, [
        rows[0].id,
        ...events
          .slice(0, 14)
          .reverse()
          .map(({ id }) => id),
        rows[1].id,
      ]);
      const notified = await db.AcNewsFeedItem.create({
        ...key,
        ac_activity_id: events[0].id,
        latest_activity_at: events[0].created_at,
        type: "newsFeed.from.notification.recommendation",
      });
      const direct = await db.AcActivity.create({
        user_id: author.id,
        post_id: posts[0].id,
        group_id: destination.id,
        community_id: incoming.community_id,
        domain_id: incoming.domain_id,
        type: "activity.post.endorsement",
        access: db.AcActivity.ACCESS_PUBLIC,
        status: "active",
        created_at: new Date(at.getTime() + 20),
      });
      await db.AcNewsFeedItem.create({
        ...key,
        ac_activity_id: direct.id,
        latest_activity_at: direct.created_at,
        type: "newsFeed.from.notification.should",
      });
      await db.sequelize.transaction(move);
      reverse = true;
      const hook = "failReplacement";
      db.AcNewsFeedProcessedRange.addHook("beforeCreate", hook, () => {
        throw new Error("Failed feed regeneration");
      });
      try {
        assert.equal(
          (await request("/news_feeds/groups/" + destination.id)).status,
          500,
        );
      } finally {
        db.AcNewsFeedProcessedRange.removeHook("beforeCreate", hook);
      }
      assert.equal(await db.AcNewsFeedItem.count({ where: stale }), 1);
      assert.equal(
        await db.AcNewsFeedItem.count({
          where: { ...dynamic, ac_activity_id: events[15].id },
        }),
        0,
      );
      const rebuilt = await page("groups");
      assert.deepEqual(rebuilt.ids, [
        rows[0].id,
        direct.id,
        ...events
          .slice(2)
          .reverse()
          .map(({ id }) => id),
        events[0].id,
        incoming.id,
        rows[1].id,
      ]);
      assert.deepEqual(await page("groups"), rebuilt);
      assert.ok(await db.AcNewsFeedItem.findByPk(notified.id));
      assert.equal(await db.AcNewsFeedItem.count({ where: stale }), 0);
      assert.equal(
        await db.AcNewsFeedItem.count({
          where: { id: outside.map(({ id }) => id) },
        }),
        outside.length,
      );
    },
  );

  for (const additions of [0, 44]) {
    await ctx.test(
      additions
        ? "a large move during feed selection only processes one page at a time"
        : "a move during feed selection includes the new activity before saving",
      async () => {
        const { rows, move, incoming, page, destination, at } =
          await discussion("feed-during-selection-" + additions);
        const extra = await db.AcActivity.bulkCreate(
          Array.from({ length: additions }, (_, i) => ({
            user_id: user.id,
            group_id: incoming.group_id,
            community_id: incoming.community_id,
            domain_id: incoming.domain_id,
            post_id: incoming.post_id,
            type: "activity.post.status.change",
            access: db.AcActivity.ACCESS_PUBLIC,
            status: "active",
            created_at: new Date(at.getTime() + i + 1),
          })),
        );
        const expected = [rows[0], ...extra.reverse(), incoming, rows[1]].map(
          ({ id }) => id,
        );
        const hook = "moveAfterCandidateLookup";
        db.AcActivity.addHook("afterFind", hook, async () => {
          db.AcActivity.removeHook("afterFind", hook);
          await db.sequelize.transaction(move);
        });
        try {
          const first = await page("groups");
          assert.deepEqual(first.ids, expected.slice(0, 20));
          // A large move can fill the entire original gap. Don't mark later
          // pages processed before the viewer asks for them.
          assert.equal(
            await db.AcNewsFeedItem.count({
              where: { group_id: destination.id, user_id: user.id },
            }),
            first.ids.length,
          );
          let cursor = first.cursor;
          for (let offset = 20; offset < expected.length; offset += 20) {
            const next = await page("groups", cursor);
            assert.deepEqual(next.ids, expected.slice(offset, offset + 20));
            cursor = next.cursor;
          }
          assert.deepEqual((await page("groups")).ids, first.ids);
        } finally {
          db.AcActivity.removeHook("afterFind", hook);
        }
      },
    );
  }

  await ctx.test(
    "a move waits for a new feed interval to commit before invalidating it",
    async () => {
      const { move, rows, incoming, page, destination } =
        await discussion("feed-saving-first");
      let pending: Promise<unknown> | undefined;
      const hook = "startMoveDuringRangeWrite";
      db.AcNewsFeedProcessedRange.addHook(
        "afterCreate",
        hook,
        async (_, { transaction }) => {
          assert.ok(transaction);
          pending = db.sequelize.transaction(move);
          await waitForBlock(db, transaction, pending);
        },
      );
      try {
        assert.deepEqual(
          (await page("groups")).ids,
          rows.map(({ id }) => id),
        );
      } finally {
        db.AcNewsFeedProcessedRange.removeHook("afterCreate", hook);
        await pending;
      }
      assert.ok(pending);
      assert.equal(
        await db.AcNewsFeedProcessedRange.count({
          where: { group_id: destination.id },
        }),
        0,
      );
      assert.deepEqual((await page("groups")).ids, [
        rows[0].id,
        incoming.id,
        rows[1].id,
      ]);
    },
  );

  for (const scope of ["groups", "communities", "domains"] as const) {
    await ctx.test(
      "a feed save waits for an uncommitted move into " + scope,
      async () => {
        const { rows, move, incoming, page } = await discussion(
          "feed-saving-" + scope,
        );
        await overlap(db, move, () => page(scope));
        assert.deepEqual((await page(scope)).ids, [
          rows[0].id,
          incoming.id,
          rows[1].id,
        ]);
      },
    );
  }

  await ctx.test(
    "resuming inside an invalidated timestamp also saves new higher activity IDs",
    async () => {
      const { page, rows, incoming, move, at, destination } = await discussion(
        "feed-cursor",
        tied,
      );
      const expected = rows.map(({ id }) => id).reverse();
      const first = await page("groups");
      assert.deepEqual(first.ids, expected.slice(0, 20));
      assert.equal(first.cursor, at.toISOString() + "~" + expected[19]);
      await db.sequelize.transaction(move);
      const rest = await page("groups", first.cursor);
      assert.deepEqual(rest.ids, expected.slice(20));
      assert.equal(rest.cursor, at.toISOString());
      assert.deepEqual((await page("groups")).ids, [
        incoming.id,
        ...expected.slice(0, 19),
      ]);
      assert.equal(
        await db.AcNewsFeedItem.count({
          where: {
            user_id: user.id,
            group_id: destination.id,
            ac_activity_id: incoming.id,
          },
        }),
        1,
      );
    },
  );
}
