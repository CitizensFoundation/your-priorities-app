import assert from "node:assert/strict";
import type { WorkerFixture } from "./index.js";
import { completed } from "../../src/utils/callback.js";
import type { DeletionJob } from "../../src/services/workers/jobTypes.js";

export async function deletionFixture(
  { db, user }: WorkerFixture,
  slug: string,
) {
  const { default: worker } =
    await import("../../src/services/workers/deletions.js");
  const run = (job: DeletionJob) =>
    completed((done) => worker.process(job, done));
  const client = { ip_address: "192.0.2.30", user_agent: "test" };
  const domain = await db.Domain.create({
    ...client,
    name: slug,
    domain_name: slug + ".invalid",
    default_locale: "en",
    access: 0,
  });
  const community = await db.Community.create({
    ...client,
    name: slug,
    hostname: slug,
    domain_id: domain.id,
    user_id: user.id,
    access: 0,
  });
  const group = await db.Group.create({
    name: slug,
    user_id: user.id,
    community_id: community.id,
    access: 0,
  });
  const author = await db.User.create({
    name: "Contributor",
    status: "active",
  });
  const common = {
    ...client,
    group_id: group.id,
    user_id: author.id,
    content_type: 0,
    status: "published",
  };
  const post = await db.Post.create({
    ...common,
    name: "Target",
    description: "Test",
    counter_points: 1,
    counter_endorsements_up: 1,
  });
  const point = await db.Point.create({
    ...common,
    user_id: user.id,
    post_id: post.id,
    content: "Reply",
    value: 1,
    counter_quality_down: 1,
  });
  const vote = await db.Endorsement.create({
    ...client,
    user_id: author.id,
    post_id: post.id,
    value: 1,
    status: "active",
  });
  const quality = await db.PointQuality.create({
    ...client,
    user_id: author.id,
    point_id: point.id,
    value: -1,
    status: "active",
  });
  const activity = await db.AcActivity.create({
    type: "activity.point.new",
    status: "active",
    access: 0,
    user_id: author.id,
    domain_id: domain.id,
    community_id: community.id,
    group_id: group.id,
    post_id: post.id,
    point_id: point.id,
  });
  return {
    client,
    domain,
    community,
    group,
    author,
    post,
    point,
    vote,
    quality,
    activity,
    run,
  };
}

export async function checkDeletion(fixture: WorkerFixture) {
  const { ctx, db, user, jobs } = fixture;
  await ctx.test(
    "deleting a discussion retains the parent, resets counters and schedules updates only after commit",
    async () => {
      const { post, point, quality, vote, activity, run } =
        await deletionFixture(fixture, "discussion");
      const before = jobs.length;
      await run({
        type: "delete-post-content",
        postId: String(post.id),
        resetCounters: true,
        useNotification: true,
        userId: user.id,
      });
      assert.partialDeepStrictEqual((await post.reload()).toJSON(), {
        counter_points: 0,
        counter_endorsements_up: 0,
        deleted: false,
      });
      assert.equal(
        (await db.Point.unscoped().findByPk(point.id))?.deleted,
        true,
      );
      assert.equal(
        (await db.PointQuality.unscoped().findByPk(quality.id))?.deleted,
        true,
      );
      assert.equal(
        (await db.Endorsement.unscoped().findByPk(vote.id))?.deleted,
        true,
      );
      assert.equal(
        (await db.AcActivity.unscoped().findByPk(activity.id))?.deleted,
        true,
      );
      assert.partialDeepStrictEqual(jobs[before], {
        name: "process-similarities",
        data: { pointId: point.id },
        options: { delay: 10000 },
      });
      assert.partialDeepStrictEqual(jobs[before + 1], {
        name: "delayed-job",
        data: {
          workData: {
            object: { type: "deletePostContentDone", offerReload: true },
          },
        },
      });
    },
  );
  await ctx.test(
    "community cleanup rolls back a failed cascade without leaving index jobs",
    async (t) => {
      const { community, group, post, point, run } = await deletionFixture(
        fixture,
        "rollback",
      );
      const before = jobs.length;
      t.mock.method(db.Group, "update", async () => {
        throw new Error("failed group cleanup");
      });
      await assert.rejects(
        run({
          type: "delete-community-content",
          communityId: community.id,
          resetCounters: true,
        }),
        /failed group cleanup/,
      );
      assert.equal((await group.reload()).deleted, false);
      assert.equal((await post.reload()).deleted, false);
      assert.equal((await point.reload()).deleted, false);
      assert.equal(jobs.length, before);
    },
  );
  await ctx.test(
    "community cleanup soft-deletes child groups and their discussions without removing the community",
    async () => {
      const { community, group, post, point, run } = await deletionFixture(
        fixture,
        "cleanup",
      );
      await run({
        type: "delete-community-content",
        communityId: community.id,
        resetCounters: true,
      });
      assert.equal((await community.reload()).counter_groups, 0);
      assert.equal(
        (await db.Group.unscoped().findByPk(group.id))?.deleted,
        true,
      );
      assert.equal((await db.Post.unscoped().findByPk(post.id))?.deleted, true);
      assert.equal(
        (await db.Point.unscoped().findByPk(point.id))?.deleted,
        true,
      );
    },
  );
  await ctx.test(
    "point cleanup distinguishes revisions from votes and rejects missing IDs",
    async () => {
      const { point, client, quality, run } = await deletionFixture(
        fixture,
        "point",
      );
      const revision = await db.PointRevision.create({
        ...client,
        status: "active",
        user_id: user.id,
        point_id: point.id,
        content: "Reply",
        value: 1,
      });
      await assert.rejects(
        run({ type: "delete-point-content" }),
        /Invalid pointId/,
      );
      await run({ type: "delete-point-content", pointId: point.id });
      assert.equal((await revision.reload()).deleted, false);
      assert.equal(await db.PointQuality.findByPk(quality.id), null);
      await run({ type: "delete-point-activities", pointId: point.id });
      assert.equal(
        (await db.PointRevision.unscoped().findByPk(revision.id))?.deleted,
        true,
      );
    },
  );
}
