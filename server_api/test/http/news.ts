import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";

export async function checkNews({
  ctx,
  db,
  user,
  domain,
  community,
  group,
  request,
  jobs,
}: HttpFixture) {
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
