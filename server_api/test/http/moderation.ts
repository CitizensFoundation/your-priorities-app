import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
import type { ModerationJob } from "../../src/services/workers/jobTypes.js";

export async function checkModeration({
  ctx,
  db,
  domain,
  user,
  request,
  jobs,
  group: elsewhere,
}: HttpFixture) {
  const { performManyModerationActions } =
    await import("../../src/services/engine/moderation/process_moderation_items.js");
  const client = { ip_address: "127.0.0.1", user_agent: "moderation" };
  const community = await db.Community.create({
    ...client,
    name: "Moderate",
    hostname: "moderate",
    domain_id: domain.id,
    user_id: user.id,
    access: 0,
  });
  const group = await db.Group.create({
    name: "Review",
    community_id: community.id,
    user_id: user.id,
    access: 0,
  });
  await group.addGroupAdmin(user);
  await community.addCommunityAdmin(user);
  const owner = await db.User.create({
    name: "Poster",
    email: "poster@example.invalid",
    status: "active",
  });
  const common = {
    ...client,
    group_id: group.id,
    user_id: owner.id,
    content_type: 0,
    status: "published",
  };
  const post = await db.Post.create({
    ...common,
    name: "For review",
    description: "Description",
    counter_flags: 2,
    data: {
      moderation: {
        toxicityScore: 0.65,
        lastReportedBy: [
          {
            source: "user",
            date: new Date(),
            userEmail: "flag@example.invalid",
            userId: user.id,
          },
        ],
      },
    },
  });
  const queued = await db.Post.create({
    ...common,
    name: "Queued",
    description: "Pending",
    status: "in_moderation_queue",
  });
  const point = await db.Point.create({
    ...common,
    post_id: post.id,
    content: "Unrevised",
    value: 1,
    counter_flags: 1,
  });
  const other = await db.Post.create({
    ...common,
    group_id: elsewhere.id,
    name: "Outside",
    description: "Another group",
    counter_flags: 4,
  });
  const outside = await db.Point.create({
    ...common,
    group_id: elsewhere.id,
    content: "Outside",
    value: -1,
    post_id: other.id,
  });
  const base = "/groups/" + group.id;
  const one = (id: number, type: string, action: string) =>
    request(
      `${base}/${id}/${type}/${action}/process_one_moderation_item`,
      "DELETE",
    );
  await ctx.test(
    "flagged count and list agree for pending posts, reports and points with no revisions",
    async () => {
      for (const path of [base, "/communities/" + community.id]) {
        assert.equal(
          (await request(path + "/flagged_content", "GET", undefined, false))
            .status,
          401,
        );
        const count = await request(path + "/flagged_content_count");
        assert.deepEqual(await count.json(), { count: 3 });
        const response = await request(path + "/flagged_content");
        assert.equal(response.status, 200);
        const items = (await response.json()) as YpModerationItem[];
        assert.equal(items.length, 3);
        assert.partialDeepStrictEqual(items[0], {
          type: "post",
          id: queued.id,
        });
        assert.partialDeepStrictEqual(items[1], {
          id: post.id,
          toxicityScore: "65%",
          user_email: "poster@example.invalid",
          lastReportedByEmail: "flag@example.invalid",
        });
        assert.partialDeepStrictEqual(items[2], {
          id: point.id,
          pointTextContent: "Unrevised",
        });
      }
    },
  );
  await ctx.test(
    "single moderation and admin comments reject items from another group",
    async () => {
      assert.equal((await one(other.id, "post", "delete")).status, 404);
      assert.equal((await one(post.id, "post", "invented")).status, 400);
      assert.equal(
        (
          await request(base + "/" + outside.id + "/adminComment", "PUT", {
            content: "Outside",
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await request(base + "/" + point.id + "/adminComment", "PUT", {
            content: "Note",
          })
        ).status,
        200,
      );
      assert.equal(
        (await point.reload()).public_data?.admin_comment?.text,
        "Note",
      );
      assert.equal((await one(queued.id, "post", "approve")).status, 200);
      assert.equal((await queued.reload()).status, "published");
      assert.equal((await one(point.id, "point", "clearFlags")).status, 200);
      assert.equal((await point.reload()).counter_flags, 0);
      assert.equal((await other.reload()).deleted, false);
    },
  );
  await ctx.test(
    "bulk moderation locks only allowed posts and their points and deduplicates selections",
    async () => {
      const payload = {
        items: [
          { id: post.id, modelType: "post" },
          { id: point.id, modelType: "point" },
          { id: other.id, modelType: "post" },
          { id: outside.id, modelType: "point" },
        ],
      };
      const response = await request(
        base + "/block/process_many_moderation_item",
        "DELETE",
        payload,
      );
      assert.equal(response.status, 200);
      assert.equal(jobs.at(-1)?.name, "process-moderation");
      const job = jobs.at(-1)?.data as ModerationJob;
      const before = jobs.length;
      assert.equal(await performManyModerationActions(job), 2);
      assert.equal(jobs.length, before + 2);
      assert.equal(await db.Post.findByPk(post.id), null);
      assert.equal(await db.Point.findByPk(point.id), null);
      assert.equal(
        (await db.Post.unscoped().findByPk(post.id))?.status,
        "blocked",
      );
      assert.equal(
        (await db.Point.unscoped().findByPk(point.id))?.status,
        "blocked",
      );
      for (const row of [other, outside])
        assert.equal((await row.reload()).status, "published");
      await assert.rejects(
        performManyModerationActions({ ...job, userId: user.id }),
        /exactly one/,
      );
      await assert.rejects(
        performManyModerationActions({
          ...job,
          groupId: undefined,
          userId: owner.id,
        }),
        /Invalid user/,
      );
    },
  );
  await ctx.test(
    "anonymizing one post sends its actual id and original author to the activity worker",
    async () => {
      const before = jobs.length;
      assert.equal((await one(post.id, "post", "anonymize")).status, 200);
      assert.partialDeepStrictEqual(jobs[before], {
        name: "process-anonymization",
        data: {
          type: "anonymize-post-activities",
          postId: post.id,
          userId: owner.id,
        },
      });
      const updated = await db.Post.unscoped().findByPk(post.id, {
        rejectOnEmpty: true,
      });
      assert.notEqual(updated.user_id, owner.id);
    },
  );
}
