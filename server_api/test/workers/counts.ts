import assert from "node:assert/strict";
import { completed } from "../../src/utils/callback.js";
import type { WorkerFixture } from "./index.js";

export async function checkCounts({ ctx, db, domain, user }: WorkerFixture) {
  const counters = await import("../../src/utils/recount_utils.js");
  const { refreshCommunity, contributors } =
    await import("../../src/utils/contentCounters.js");
  const client = { ip_address: "127.0.0.1", user_agent: "counts" };
  const author = await db.User.create({
    name: "Post writer",
    status: "active",
  });
  const voter = await db.User.create({ name: "Voter", status: "active" });
  const community = await db.Community.create({
    ...client,
    name: "Recount",
    hostname: "recount",
    domain_id: domain.id,
    user_id: user.id,
    access: 0,
  });
  const group = await db.Group.create({
    name: "Contributors",
    community_id: community.id,
    user_id: user.id,
    access: 0,
  });
  const folder = await db.Group.create({
    name: "Folder",
    is_group_folder: true,
    community_id: community.id,
    user_id: user.id,
    access: 0,
    counter_posts: 99,
  });
  const post = await db.Post.create({
    ...client,
    group_id: group.id,
    user_id: author.id,
    description: "test",
    name: "Idea",
    status: "published",
    content_type: 0,
  });
  const point = await db.Point.create({
    ...client,
    group_id: group.id,
    post_id: post.id,
    user_id: user.id,
    content: "Evidence",
    value: 1,
    status: "published",
  });
  await db.PointQuality.create({
    ...client,
    point_id: point.id,
    user_id: voter.id,
    value: -1,
    status: "active",
  });
  await db.Endorsement.create({
    ...client,
    user_id: user.id,
    post_id: post.id,
    value: 1,
    status: "active",
  });
  await db.Endorsement.create({
    ...client,
    user_id: voter.id,
    post_id: post.id,
    value: -1,
    status: "active",
    deleted: true,
  });
  await ctx.test(
    "post and point recounts see the caller's transaction and revert on rollback",
    async () => {
      await assert.rejects(
        db.sequelize.transaction(async (transaction) => {
          await completed((done) =>
            counters.recountPosts([post.id, post.id], done, transaction),
          );
          await completed((done) =>
            counters.recountPoints([point.id], done, transaction),
          );
          assert.partialDeepStrictEqual(
            (await post.reload({ transaction })).toJSON(),
            {
              counter_endorsements_up: 1,
              counter_endorsements_down: 0,
              counter_points: 1,
            },
          );
          assert.equal(
            (await point.reload({ transaction })).counter_quality_down,
            1,
          );
          throw new Error("rollback counter test");
        }),
        /rollback counter test/,
      );
      assert.equal((await point.reload()).counter_quality_down, 0);
      assert.equal((await post.reload()).counter_points, 0);
    },
  );
  await ctx.test(
    "community counts deduplicate authors and voters, exclude folder totals and count no unrelated votes",
    async () => {
      await refreshCommunity(community.id);
      assert.deepEqual(
        new Set(await contributors(group.id)),
        new Set([author.id, voter.id, user.id]),
      );
      for (const record of [community, group])
        assert.partialDeepStrictEqual((await record.reload()).toJSON(), {
          counter_users: 3,
          counter_posts: 1,
          counter_points: 1,
        });
      assert.equal((await folder.reload()).counter_posts, 99);
    },
  );
}
