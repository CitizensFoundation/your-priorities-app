import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { recountALLCommunityGroupCounts } from "../../src/scripts/recountALLCommunityGroupCounts.js";
import { recountAll } from "../../src/scripts/recountAll.js";
import { recountCommunity } from "../../src/scripts/recountCommunity.js";
import { recountGroup } from "../../src/scripts/recountGroup.js";
import { recountGroupNoUserChange } from "../../src/scripts/recountGroupNoUserChange.js";

import { recountRecursiveCommunities } from "../../src/scripts/recount/recount_recursive_communities.js";

export async function checkRecountCommands(fixture: WorkerFixture) {
  const { db, ctx, user } = fixture;
  await ctx.test(
    "group recount updates votes and revisions, with separate membership and contributor totals",
    async () => {
      const { community, group, post, point, author, client } =
        await deletionFixture(fixture, "cmd-group-recount");
      const groupId = String(group.id);
      await group.addGroupUser(user.id);
      await group.update({
        counter_users: 28,
        counter_posts: 32,
        counter_points: 0,
      });
      await post.update({
        counter_endorsements_up: 0,
        counter_endorsements_down: 6,
        counter_points: 0,
      });
      await point.update({ counter_revisions: 6, counter_quality_down: 0 });
      await db.PointRevision.create({
        ...client,
        point_id: point.id,
        user_id: author.id,
        content: "Old",
        value: 1,
        status: "published",
      });
      await db.Point.create({
        ...client,
        post_id: post.id,
        group_id: group.id,
        status: "published",
        content: "News",
        value: 0,
        user_id: user.id,
      });
      await recountGroupNoUserChange(db, [groupId]);
      assert.equal((await group.reload()).counter_users, 28);
      assert.equal(group.counter_points, 1);
      assert.equal((await point.reload()).counter_quality_down, 1);
      assert.equal(point.counter_revisions, 1);
      assert.equal((await post.reload()).counter_endorsements_up, 1);
      assert.equal(post.counter_endorsements_down, 0);
      assert.equal(post.counter_points, 1);
      await recountGroup(db, [groupId]);
      assert.equal((await group.reload()).counter_users, 1);
      await recountCommunity(db, [String(community.id)]);
      assert.equal((await community.reload()).counter_users, 2);
      assert.equal(community.counter_posts, 1);
      await post.update({ counter_points: 25 });
      await recountAll(db);
      assert.equal((await post.reload()).counter_points, 1);
    },
  );
  await ctx.test(
    "recursive recount visits shared and cyclic links once for each opted-in root",
    async () => {
      const a = await deletionFixture(fixture, "cmd-root");
      const b = await deletionFixture(fixture, "cmd-linked");
      for (const [source, target] of [
        [a, b],
        [b, a],
      ]) {
        await source.community.update({
          configuration: { recalculateCountersRecursively: true },
        });
        await source.group.addGroupUsers([user.id, source.author.id]);
        await source.group.update({ counter_posts: 2, counter_points: 3 });
        for (let i = 0; i < 2; i++)
          await db.Group.create({
            community_id: source.community.id,
            name: "Link",
            user_id: user.id,
            access: 0,
            configuration: { actAsLinkToCommunityId: target.community.id },
            counter_posts: 100,
          });
        await db.Group.create({
          community_id: source.community.id,
          name: "Folder",
          user_id: user.id,
          access: 0,
          is_group_folder: true,
          counter_posts: 100,
        });
      }
      await recountALLCommunityGroupCounts(db);
      assert.equal((await a.community.reload()).counter_groups, 4);
      await recountRecursiveCommunities(db);
      for (const { community } of [a, b]) {
        await community.reload();
        assert.equal(community.counter_posts, 4);
        assert.equal(community.counter_points, 6);
        assert.equal(community.counter_users, 3);
        assert.equal(community.counter_groups, 2);
      }
    },
  );
}
