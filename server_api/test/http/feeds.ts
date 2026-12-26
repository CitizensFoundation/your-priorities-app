import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { HttpFixture } from "../backendHttp.js";
import { completed } from "../../src/utils/callback.js";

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
    ...author,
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
      const list = async (query = "") => {
        const response = await request("/notifications" + query);
        assert.equal(response.status, 200);
        return (await response.json()) as {
          notifications: { id: number; AcActivities: { id: number }[] }[];
          unViewedCount: number;
        };
      };
      const first = await list();
      assert.equal(
        first.notifications.find((item) => item.id === mine.id)?.AcActivities[0]
          .id,
        activity.id,
      );
      assert.ok(!first.notifications.some((item) => item.id === theirs.id));
      assert.equal(
        (await list("?beforeDate=2000-01-01")).notifications.length,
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
      assert.equal((await list()).unViewedCount, 0);
      assert.equal((await theirs.reload()).viewed, false);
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

  await ctx.test(
    "recommendations preserve service order, filter other groups and cache by viewer",
    async (t) => {
      const second = await db.Post.create({ ...input, name: "Another" });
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
      const list = (await (await request(base)).json()) as { id: number }[];
      assert.deepEqual(
        list.map((r) => r.id).sort(),
        [post.id, second.id].sort(),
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
