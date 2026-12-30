import { checkDiscussionMoves } from "./discussionMoves.js";
import { checkTranscripts } from "./transcripts.js";
import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
import { checkNavigation } from "./navigation.js";
import { overlap } from "../workers/overlap.js";

export async function checkContributions(fixture: HttpFixture) {
  const {
    ctx,
    db,
    user,
    community,
    group: otherGroup,
    request,
    redisClient,
  } = fixture;
  const group = await db.Group.create({
    name: "Discussion",
    community_id: community.id,
    user_id: user.id,
    access: 0,
    configuration: { canVote: true, canAddNewPosts: true },
  });
  await group.addGroupAdmin(user.id);
  const input = {
    name: "Trees",
    description: "Plant more trees",
    location: "",
    categoryId: "",
    coverMediaType: "none",
    contacTelephone: "test-phone",
    postValCode: "fixture",
    structuredAnswersJson: '[{"value":"yes"}]',
  };
  const created = await request("/posts/" + group.id, "POST", input);
  assert.equal(created.status, 200);
  const { id, newEndorsement } = (await created.json()) as {
    id: number;
    newEndorsement: { id: number };
  };
  const post = await db.Post.findByPk(id, { rejectOnEmpty: true });
  const path = "/posts/" + id;

  await ctx.test(
    "the author, first endorsement, private fields and first revision survive a post edit",
    async () => {
      assert.equal(post.user_id, user.id);
      assert.equal(post.data?.contact?.telephone, "test-phone");
      assert.equal(post.data?.browserFingerprint, "fixture");
      assert.equal(post.counter_endorsements_up, 1);
      assert.equal(
        (await db.Endorsement.findByPk(newEndorsement.id))?.post_id,
        id,
      );
      assert.equal(await db.PostRevision.count({ where: { post_id: id } }), 1);
      assert.equal(
        (
          await request(path, "PUT", {
            ...input,
            name: "Trees edited",
            contacTelephone: undefined,
            structuredAnswersJson: "{",
          })
        ).status,
        200,
      );
      await post.reload();
      assert.equal(post.name, "Trees edited");
      assert.equal(post.data?.contact?.telephone, "test-phone");
      assert.deepEqual(post.public_data?.structuredAnswersJson, [
        { value: "yes" },
      ]);
      const fetched = await request(path);
      assert.equal(fetched.status, 200);
      const body = (await fetched.json()) as Record<string, unknown>;
      assert.ok(!("data" in body));
      assert.equal(body.name, "Trees edited");
    },
  );
  await ctx.test(
    "changing and removing an endorsement keeps both counters consistent",
    async () => {
      const uri = path + "/endorse";
      const change = await request(uri, "POST", {
        value: -1,
        endorsementValCode: "changed",
      });
      assert.equal(change.status, 200);
      assert.equal(
        ((await change.json()) as { oldEndorsementValue: number })
          .oldEndorsementValue,
        1,
      );
      await post.reload();
      assert.equal(post.counter_endorsements_up, 0);
      assert.equal(post.counter_endorsements_down, 1);
      assert.equal((await request(uri, "DELETE")).status, 200);
      assert.equal((await post.reload()).counter_endorsements_down, 0);
      assert.equal((await request(uri, "POST", { value: 0 })).status, 400);
      const votes = await Promise.all([
        request(uri, "POST", { value: 1 }),
        request(uri, "POST", { value: 1 }),
      ]);
      assert.deepEqual(
        votes.map((v) => v.status),
        [200, 200],
      );
      assert.equal((await post.reload()).counter_endorsements_up, 1);
      assert.equal(
        await db.Endorsement.count({
          where: { user_id: user.id, post_id: id },
        }),
        1,
      );
      await group.update({
        configuration: { ...group.configuration, canVote: false },
      });
      assert.equal((await request(uri, "POST", { value: -1 })).status, 401);
      await group.update({
        configuration: { ...group.configuration, canVote: true },
      });
    },
  );

  const pointForm = {
    postId: id,
    value: 1,
    content: "More shade",
    pointValCode: "point-fingerprint",
  };
  await ctx.test(
    "malformed point IDs fail before a reply or activity is written",
    async () => {
      const before = fixture.jobs.length;
      for (const fields of [
        { postId: [id] },
        { videoId: "not-an-id" },
        { audioId: { id: 1 } },
      ]) {
        const result = await request("/points/" + group.id, "POST", {
          ...pointForm,
          ...fields,
        });
        assert.equal(result.status, 400);
      }
      assert.equal((await post.reload()).counter_points, 0);
      assert.equal(await db.Point.count({ where: { post_id: id } }), 0);
      assert.equal(fixture.jobs.length, before);
    },
  );
  await ctx.test(
    "a point cannot be attached to a post in a different group",
    async () => {
      const before = await db.PointRevision.count();
      const result = await request(
        "/points/" + otherGroup.id,
        "POST",
        pointForm,
      );
      assert.equal(result.status, 404);
      assert.equal((await post.reload()).counter_points, 0);
      assert.equal(await db.Point.count({ where: { post_id: id } }), 0);
      assert.equal(await db.PointRevision.count(), before);
    },
  );
  await ctx.test(
    "point creation rejects the old group after waiting for a post move",
    async () => {
      const moved = await db.Post.create({
        user_id: user.id,
        group_id: group.id,
        name: "Concurrent move",
        description: "Test",
        content_type: 0,
        status: "published",
        ip_address: "127.0.0.1",
        user_agent: "test",
      });
      const before = fixture.jobs.length;
      let status: number | undefined;
      await overlap(
        db,
        (transaction) =>
          moved.update({ group_id: otherGroup.id }, { transaction }),
        async () => {
          status = (
            await request("/points/" + group.id, "POST", {
              ...pointForm,
              postId: moved.id,
            })
          ).status;
        },
      );
      assert.equal(status, 404);
      assert.equal((await moved.reload()).counter_points, 0);
      assert.equal(await db.Point.count({ where: { post_id: moved.id } }), 0);
      assert.equal(fixture.jobs.length, before);
    },
  );
  const key = "cache:post_points:" + id + ":";
  assert.deepEqual(await (await request(path + "/points")).json(), {
    points: [],
    count: 0,
  });
  assert.ok(await redisClient.get(key));
  const added = await request("/points/" + group.id, "POST", pointForm);
  assert.equal(added.status, 200);
  const { id: pointId } = (await added.json()) as { id: number };
  const point = await db.Point.findByPk(pointId, { rejectOnEmpty: true });
  const pointUri = "/points/" + pointId;
  await ctx.test(
    "point creation bypasses the stale list for the submitter and loads revisions",
    async () => {
      assert.equal(point.data?.browserFingerprint, "point-fingerprint");
      assert.equal((await post.reload()).counter_points, 1);
      assert.equal(
        await db.PointRevision.count({ where: { point_id: pointId } }),
        1,
      );
      assert.equal(await redisClient.get("newUserPoint_" + user.id), "{}");
      const response = await request(path + "/points");
      assert.equal(response.status, 200);
      const result = (await response.json()) as {
        count: number;
        points: { id: number }[];
      };
      assert.equal(result.count, 1);
      assert.equal(result.points[0].id, pointId);
      assert.deepEqual(await (await request(path + "/newPoints")).json(), []);
      const recent = await request(
        path + "/newPoints?latestPointCreatedAt=2020-01-01T00:00:00.000Z",
      );
      assert.equal(recent.status, 200);
      assert.equal(((await recent.json()) as { id: number }[])[0].id, pointId);
      assert.equal(
        (await request(pointUri, "PUT", { content: "Cooler shade" })).status,
        200,
      );
      assert.equal(
        await db.PointRevision.count({ where: { point_id: pointId } }),
        2,
      );
    },
  );
  await ctx.test(
    "two first point votes, a change of direction and a removal leave one vote row",
    async () => {
      const uri = pointUri + "/pointQuality";
      const votes = await Promise.all([
        request(uri, "POST", { value: 1 }),
        request(uri, "POST", { value: 1 }),
      ]);
      assert.deepEqual(
        votes.map((v) => v.status),
        [200, 200],
      );
      assert.equal((await point.reload()).counter_quality_up, 1);
      assert.equal(
        await db.PointQuality.count({
          where: { point_id: pointId, user_id: user.id },
        }),
        1,
      );
      const change = await request(uri, "POST", { value: -1 });
      assert.equal(change.status, 200);
      assert.equal(
        ((await change.json()) as { oldPointQualityValue: number })
          .oldPointQualityValue,
        1,
      );
      await point.reload();
      assert.equal(point.counter_quality_up, 0);
      assert.equal(point.counter_quality_down, 1);
      assert.equal((await request(uri, "DELETE")).status, 200);
      assert.equal((await point.reload()).counter_quality_down, 0);
      await point.update({ counter_quality_up: 6 });
      assert.equal(
        (await request(pointUri, "PUT", { content: "Too late" })).status,
        401,
      );
      await point.update({ counter_quality_up: 0 });
    },
  );
  await ctx.test(
    "recounts preserve HTTP vote direction for non-unit values and ignore removed votes",
    async () => {
      const { refreshPost, refreshPoint } =
        await import("../../src/utils/contentCounters.js");
      const endorse = path + "/endorse";
      const quality = pointUri + "/pointQuality";
      for (const value of [2, -3, 0]) {
        for (const url of [endorse, quality]) {
          const response = value
            ? await request(url, "POST", { value })
            : await request(url, "DELETE");
          assert.equal(response.status, 200);
        }
        const expected = [Number(value > 0), Number(value < 0)];
        const check = async () => {
          await post.reload();
          await point.reload();
          assert.deepEqual(
            [post.counter_endorsements_up, post.counter_endorsements_down],
            expected,
          );
          assert.deepEqual(
            [point.counter_quality_up, point.counter_quality_down],
            expected,
          );
        };
        await check();
        await refreshPost(post.id);
        await refreshPoint(point.id);
        await check();
      }
    },
  );
  await ctx.test(
    "post status changes with and without an announcement stay distinct",
    async () => {
      assert.equal(
        (
          await request(path + "/status_change_no_emails", "POST", {
            official_status: 2,
          })
        ).status,
        200,
      );
      assert.equal((await post.reload()).official_status, 2);
      assert.equal(
        await db.PostStatusChange.count({ where: { post_id: id } }),
        0,
      );
      assert.equal(
        (
          await request(path + "/status_change", "POST", {
            official_status: 0,
            content: "Open again",
          })
        ).status,
        200,
      );
      assert.equal((await post.reload()).official_status, 0);
      assert.equal(
        await db.PostStatusChange.count({ where: { post_id: id } }),
        1,
      );
    },
  );
  await checkNavigation(fixture);
  await checkTranscripts(fixture, post, point);
  await checkDiscussionMoves(fixture);
  await ctx.test("a group folder is not a post destination", async () => {
    const folder = await db.Group.create({
      name: "Folder",
      community_id: community.id,
      user_id: user.id,
      access: 0,
      is_group_folder: true,
    });
    assert.equal(
      (await request(path + "/" + folder.id + "/move", "PUT")).status,
      404,
    );
    assert.equal((await post.reload()).group_id, group.id);
  });
  await ctx.test(
    "a move commits or rolls back points, activities and saved feed invalidation together",
    async () => {
      const move = path + "/" + otherGroup.id + "/move";
      // The isolated queue only records activity requests. Seed a delivered row
      // so the move also exercises activities already present in PostgreSQL.
      const activityFields = {
        user_id: user.id,
        community_id: community.id,
        group_id: group.id,
        domain_id: fixture.domain.id,
        post_id: id,
        access: db.AcActivity.ACCESS_GROUP,
        type: "activity.post.new",
      };
      const existing = await db.AcActivity.create({
        ...activityFields,
        status: "active",
      });
      const inactive = await db.AcActivity.create({
        ...activityFields,
        status: "inactive",
      });
      const item = {
        user_id: user.id,
        ac_activity_id: existing.id,
        latest_activity_at: existing.created_at,
        type: "newsFeed.dynamic.recommendation",
      };
      const saved = await db.AcNewsFeedItem.create({
        ...item,
        group_id: group.id,
      });
      const retained = await db.AcNewsFeedItem.create({
        ...item,
        community_id: community.id,
      });
      const hook = "failAfterInvalidation";
      db.AcNewsFeedItem.addHook("afterBulkUpdate", hook, () => {
        throw new Error("Simulated move failure");
      });
      try {
        assert.equal((await request(move, "PUT")).status, 500);
      } finally {
        db.AcNewsFeedItem.removeHook("afterBulkUpdate", hook);
      }
      assert.equal((await post.reload()).group_id, group.id);
      assert.equal((await point.reload()).group_id, group.id);
      assert.equal((await existing.reload()).group_id, group.id);
      assert.ok(await db.AcNewsFeedItem.findByPk(saved.id));
      const result = await request(move, "PUT");
      assert.equal(result.status, 200);
      assert.equal((await post.reload()).group_id, otherGroup.id);
      await point.reload();
      assert.equal(point.group_id, otherGroup.id);
      assert.equal(point.community_id, community.id);
      const activity = await db.AcActivity.findOne({
        where: { post_id: id },
        rejectOnEmpty: true,
      });
      assert.equal(activity.group_id, otherGroup.id);
      assert.equal(activity.community_id, community.id);
      assert.partialDeepStrictEqual(
        (await db.AcActivity.unscoped().findByPk(inactive.id))?.toJSON(),
        { group_id: otherGroup.id, status: "inactive" },
      );
      assert.equal(await db.AcNewsFeedItem.findByPk(saved.id), null);
      assert.ok(await db.AcNewsFeedItem.findByPk(retained.id));
      assert.equal(
        (await request(path + "/" + group.id + "/move", "PUT")).status,
        200,
      );
    },
  );
  await ctx.test(
    "soft removal updates counters and records the original queued deletion requests",
    async () => {
      const start = fixture.jobs.length;
      assert.equal((await request(pointUri, "DELETE")).status, 200);
      assert.equal((await post.reload()).counter_points, 0);
      assert.equal(await db.Point.findByPk(pointId), null);
      assert.equal((await request(path, "DELETE")).status, 200);
      assert.equal(await db.Post.findByPk(id), null);
      assert.equal((await db.Post.unscoped().findByPk(id))?.deleted, true);
      assert.deepEqual(
        fixture.jobs
          .slice(start)
          .filter((job) => job.name === "process-deletion")
          .map((job) => job.data),
        [
          { type: "delete-point-content", pointId, userId: user.id },
          {
            type: "delete-post-content",
            postId: id,
            postName: post.name,
            userId: user.id,
            includePoints: true,
          },
        ],
      );
    },
  );
  await ctx.test(
    "local video IDs and Ziggeo tokens attach to the new point only",
    async () => {
      const discussion = await db.Post.create({
        group_id: group.id,
        user_id: user.id,
        name: "Clips",
        description: "Test",
        content_type: 0,
        status: "published",
        ip_address: "127.0.0.1",
        user_agent: "test",
      });
      const local = await db.Video.create({
        user_id: user.id,
        ip_address: "127.0.0.1",
        user_agent: "test",
        meta: {
          fileKey: "clip.mp4",
          endPoint: "example.invalid",
          publicBucket: "clips",
        },
      });
      for (const media of [
        { videoId: String(local.id) },
        { videoId: "external-token", isZiggeo: true },
      ]) {
        const response = await request("/points/" + group.id, "POST", {
          ...pointForm,
          postId: String(discussion.id),
          ...media,
        });
        assert.equal(response.status, 200);
        const saved = (await response.json()) as { id: number };
        const reply = await db.Point.findByPk(saved.id, {
          rejectOnEmpty: true,
        });
        const videos = await reply.getPointVideos();
        assert.equal(videos.length, 1);
        if (media.isZiggeo)
          assert.deepEqual(videos[0].formats, [media.videoId]);
        else assert.equal(videos[0].id, local.id);
        assert.equal(await group.hasGroupLogoVideo(videos[0].id), false);
      }
    },
  );
}
