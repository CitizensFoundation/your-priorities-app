import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
import { deletionFixture } from "../workers/deletion.js";
import { overlap } from "../workers/overlap.js";

export async function checkNews(fixture: HttpFixture) {
  const { ctx, db, user, domain, community, group, request, jobs } = fixture;
  await ctx.test(
    "stories and comments add one collection point each and deletion restores the original totals",
    async () => {
      const { group, community, domain, post, point } = await deletionFixture(
        fixture,
        "news-counters",
      );
      const folder = await db.Group.create({
        name: "News folder",
        is_group_folder: true,
        community_id: community.id,
        access: 0,
      });
      await group.update({ in_group_folder_id: folder.id });
      await group.addGroupAdmin(user);
      const original = { counter_points: 1, counter_posts: 1 };
      await group.update(original);
      await folder.update(original);
      await community.update(original);
      await domain.update(original);
      const check = async (points: number) => {
        for (const row of [group, folder, community, domain]) {
          await row.reload();
          assert.equal(row.counter_points, points, row.name);
          assert.equal(row.counter_posts, 1, row.name);
        }
        assert.equal((await post.reload()).counter_points, 1);
      };
      for (const attached of [false, true]) {
        const content = attached ? "Post update" : "Group update";
        const url =
          "/groups/" + group.id + (attached ? "/post" : "") + "/news_story";
        assert.equal(
          (
            await request(url, "POST", {
              point: { content },
              ...(attached && { post_id: post.id }),
            })
          ).status,
          200,
        );
        const story = await db.Point.findOne({
          where: { content, group_id: group.id },
          rejectOnEmpty: true,
        });
        await check(2);
        const parent = attached ? point : story;
        assert.equal(
          (
            await request("/points/" + parent.id + "/comment", "POST", {
              comment: { content: "Thanks" },
            })
          ).status,
          200,
        );
        const reply = await db.Point.findOne({
          where: { parent_point_id: parent.id },
          rejectOnEmpty: true,
        });
        await check(3);
        assert.equal(
          (await request("/points/" + reply.id, "DELETE")).status,
          200,
        );
        await check(2);
        assert.equal(
          (await request("/points/" + story.id, "DELETE")).status,
          200,
        );
        await check(1);
      }
    },
  );
  await ctx.test(
    "a story published while its group moves follows the new ancestry and counters",
    async () => {
      const from = await deletionFixture(fixture, "news-moving-group");
      const to = await deletionFixture(fixture, "news-moving-target");
      await from.group.addGroupAdmin(user);
      const before = jobs.length;
      await overlap(
        db,
        (transaction) =>
          from.group.update({ community_id: to.community.id }, { transaction }),
        async () => {
          const response = await request(
            "/groups/" + from.group.id + "/news_story",
            "POST",
            { point: { content: "Moving story" } },
          );
          assert.equal(response.status, 200);
        },
        async (transaction) => {
          assert.equal(
            await db.Point.count({
              where: { content: "Moving story" },
              transaction,
            }),
            0,
          );
          assert.equal(jobs.length, before);
        },
      );
      const story = await db.Point.findOne({
        where: { group_id: from.group.id, content: "Moving story" },
        rejectOnEmpty: true,
      });
      assert.equal(story.community_id, to.community.id);
      assert.equal(story.domain_id, to.domain.id);
      for (const row of [from.group, to.community, to.domain])
        assert.equal((await row.reload()).counter_points, 1);
      for (const row of [from.community, from.domain])
        assert.equal((await row.reload()).counter_points, 0);
    },
  );
  await ctx.test(
    "a failed ancestor counter rolls back the news story and its revision without queuing work",
    async () => {
      const { group, community } = await deletionFixture(
        fixture,
        "news-rollback",
      );
      await group.addGroupAdmin(user);
      const before = jobs.length;
      const revisions = await db.PointRevision.count();
      const hook = "failNewsCounter";
      db.Domain.addHook("beforeUpdate", hook, () => {
        throw new Error("Failed news counter");
      });
      try {
        assert.equal(
          (
            await request("/groups/" + group.id + "/news_story", "POST", {
              point: { content: "Failed story" },
            })
          ).status,
          500,
        );
      } finally {
        db.Domain.removeHook("beforeUpdate", hook);
      }
      assert.equal(await db.Point.count({ where: { group_id: group.id } }), 1);
      assert.equal(await db.PointRevision.count(), revisions);
      assert.equal((await group.reload()).counter_points, 0);
      assert.equal((await community.reload()).counter_points, 0);
      assert.equal(jobs.length, before);
    },
  );

  await ctx.test(
    "community and domain stories cannot be redirected to an owned group with the placeholder name",
    async () => {
      const { hiddenPointGroup } =
        await import("../../src/services/engine/notifications/deliveryFilter.js");
      const foreign = await deletionFixture(fixture, "news-namesake");
      const originalName = foreign.group.name;
      await foreign.group.update({ name: hiddenPointGroup });
      try {
        const routes = [
          { path: "/communities/" + community.id, parent: community.id },
          { path: "/domains/" + domain.id, parent: null },
        ];
        const stories = [];
        for (const { path } of routes) {
          const content = "Authorized at " + path;
          assert.equal(
            (
              await request(path + "/news_story", "POST", {
                point: { content },
              })
            ).status,
            200,
          );
          stories.push(
            await db.Point.findOne({ where: { content }, rejectOnEmpty: true }),
          );
        }
        for (const [i, story] of stories.entries()) {
          assert.notEqual(story.group_id, foreign.group.id);
          assert.equal(story.group_id, stories[0].group_id);
          assert.equal(story.community_id, routes[i].parent);
          assert.equal(story.domain_id, domain.id);
          assert.ok(story.group_id);
          const shared = await db.Group.findByPk(story.group_id, {
            rejectOnEmpty: true,
          });
          assert.equal(shared.community_id, null);
          assert.equal(shared.name, hiddenPointGroup);
        }
        for (const row of [foreign.group, foreign.community, foreign.domain])
          assert.equal((await row.reload()).counter_points, 0);
      } finally {
        await foreign.group.update({ name: originalName });
      }
    },
  );

  const paths = [
    ["/groups/", "group", group.id],
    ["/communities/", "community", community.id],
    ["/domains/", "domain", domain.id],
  ] as const;
  await ctx.test(
    "collection stories use the authorized URL and retain client responses, fingerprints and moderation",
    async () => {
      for (const [prefix, scope, id] of paths) {
        const content = scope + " news";
        const story = { content, embed_data: { title: scope } };
        const uri = prefix + id + "/news_story";
        const key = (scope + "_id") as
          "group_id" | "community_id" | "domain_id";
        const pending = jobs.length;
        assert.equal(
          (await request(uri, "POST", { point: story, [key]: id + 1 })).status,
          400,
        );
        assert.equal((await request(uri, "POST", {})).status, 400);
        assert.equal(jobs.length, pending);
        const response = await request(uri, "POST", {
          point: story,
          [key]: String(id),
          pointValCode: "test-news",
          subType: "bulkOperation",
          deleted: true,
        });
        assert.equal(response.status, 200, scope);
        const row = await db.Point.findOne({
          where: { content, content_type: db.Point.CONTENT_NEWS_STORY },
          rejectOnEmpty: true,
        });
        assert.equal(row[key], id);
        assert.equal(row.user_id, user.id);
        assert.deepEqual(row.embed_data, story.embed_data);
        assert.equal(row.data?.browserFingerprint, "test-news");
        assert.equal((await row.getPointRevisions())[0].content, content);
        if (scope === "group")
          assert.deepEqual(await response.json(), { point_id: row.id });
        else assert.equal(await response.text(), "OK");
        assert.deepEqual(
          jobs.slice(pending).map((job) => job.name),
          ["process-moderation", "delayed-job"],
        );
        await row.destroy();
      }
    },
  );

  await ctx.test("post stories stay in the route's group", async () => {
    const other = await db.Group.create({
      name: "News",
      access: 0,
      community_id: community.id,
      user_id: user.id,
    });
    await other.addGroupAdmin(user);
    const post = await db.Post.create({
      name: "News target",
      content_type: 0,
      description: "Post news",
      group_id: group.id,
      status: "published",
      user_id: user.id,
      ip_address: "127.0.0.1",
      user_agent: "News",
    });
    const uri = (id: number) => "/groups/" + id + "/post/news_story";
    const body = { post_id: post.id, point: { content: "Post announcement" } };
    const before = jobs.length;
    assert.equal((await request(uri(other.id), "POST", body)).status, 404);
    assert.equal(jobs.length, before);
    assert.equal((await post.getPoints()).length, 0);
    const response = await request(uri(group.id), "POST", body);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "OK");
    const [row] = await post.getPoints();
    assert.equal(row.group_id, group.id);
    assert.equal(row.community_id, community.id);
    assert.equal(row.domain_id, domain.id);
    await row.destroy();
    await post.destroy();
    await other.destroy();
  });

  await ctx.test(
    "collection activity removal preserves the activity ID response",
    async () => {
      for (const [prefix, , id] of paths) {
        const activity = await db.AcActivity.create({
          type: "activity.point.newsStory.new",
          domain_id: domain.id,
          community_id: community.id,
          group_id: group.id,
          user_id: user.id,
          access: 0,
          status: "active",
        });
        const uri = prefix + id + "/" + activity.id + "/delete_activity";
        const response = await request(uri, "DELETE");
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { activityId: activity.id });
        assert.equal(
          (await db.AcActivity.unscoped().findByPk(activity.id))?.deleted,
          true,
        );
        assert.equal((await request(uri, "DELETE")).status, 404);
      }
    },
  );
}
