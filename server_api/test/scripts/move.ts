import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { moveCommunityToDomain } from "../../src/scripts/moveCommunityToDomain.js";
import { moveGroupToCommunity } from "../../src/scripts/moveGroupToCommunity.js";
import { movePostToGroup } from "../../src/scripts/movePostToGroup.js";
import { movePostsToGroupsRecountGroupFromUrl } from "../../src/scripts/movePostsToGroupsRecountGroupFromUrl.js";
import { undeleteGroupAndAllContent } from "../../src/scripts/undeleteGroupAndAllContent.js";
import { undeletePost } from "../../src/scripts/undeletePost.js";

import { inputFile } from "./input.js";

export async function checkMoveCommands(fixture: WorkerFixture) {
  const { ctx, db } = fixture;
  await ctx.test(
    "moves keep activity and point parents consistent and recount both sides of a batch",
    async (t) => {
      const a = await deletionFixture(fixture, "move-first");
      const b = await deletionFixture(fixture, "move-next");
      const c = await deletionFixture(fixture, "move-last");
      await b.point.update({
        community_id: b.community.id,
        domain_id: b.domain.id,
      });
      const { group, post, point, vote, activity } = a;
      const source = String(post.id),
        target = String(b.group.id);
      const bad = await inputFile(
        t,
        `post,group\n${source},${target}\n${b.post.id},99999999`,
      );
      await assert.rejects(
        movePostsToGroupsRecountGroupFromUrl(db, [bad]),
        /destination/,
      );
      assert.equal((await post.reload()).group_id, group.id);
      assert.equal((await activity.reload()).community_id, a.community.id);
      const file = await inputFile(t, `post,group\n${source},${target}`);
      await movePostsToGroupsRecountGroupFromUrl(db, [file]);
      assert.equal((await a.community.reload()).counter_posts, 0);
      assert.equal((await b.community.reload()).counter_posts, 2);
      assert.equal((await b.group.reload()).counter_points, 2);
      assert.equal((await vote.reload()).group_id, b.group.id);
      assert.equal((await point.reload()).domain_id, b.domain.id);
      assert.equal((await activity.reload()).community_id, b.community.id);
      await movePostToGroup(db, [source, String(group.id)]);
      assert.equal((await post.reload()).group_id, group.id);
      await moveGroupToCommunity(db, [
        String(group.id),
        String(c.community.id),
      ]);
      assert.equal((await point.reload()).community_id, c.community.id);
      assert.equal((await activity.reload()).domain_id, c.domain.id);
      await moveCommunityToDomain(db, [
        String(c.community.id),
        String(a.domain.id),
      ]);
      assert.equal((await point.reload()).domain_id, a.domain.id);
      assert.equal((await activity.reload()).domain_id, a.domain.id);
      assert.equal((await b.point.reload()).domain_id, b.domain.id);
    },
  );
  await ctx.test(
    "restore operations follow only the requested post or group's relationships",
    async () => {
      const a = await deletionFixture(fixture, "restore-one");
      const b = await deletionFixture(fixture, "restore-all");
      const c = await deletionFixture(fixture, "keep-deleted");
      for (const { post, point, vote, quality, client, author } of [a, b, c]) {
        await db.PointRevision.create({
          ...client,
          user_id: author.id,
          point_id: point.id,
          status: "published",
          value: 1,
          content: "former",
          deleted: true,
        });
        await point.update({ deleted: true, deleted_at: new Date() });
        await post.update({ deleted: true, deleted_at: new Date() });
        await quality.update({ deleted: true });
        await vote.update({ deleted: true });
      }
      await b.group.update({ deleted: true });
      await undeletePost(db, [String(a.post.id)]);
      await undeleteGroupAndAllContent(db, [String(b.group.id)]);
      for (const { post, point, vote, quality, group } of [a, b]) {
        assert.ok(await db.Group.findByPk(group.id));
        assert.equal((await db.Post.findByPk(post.id))?.deleted_at, null);
        assert.equal((await db.Point.findByPk(point.id))?.deleted_at, null);
        assert.ok(await db.PointQuality.findByPk(quality.id));
        assert.ok(await db.Endorsement.findByPk(vote.id));
        assert.equal(
          await db.PointRevision.count({ where: { point_id: point.id } }),
          1,
        );
      }
      assert.equal(await db.Post.findByPk(c.post.id), null);
      assert.equal(await db.Endorsement.findByPk(c.vote.id), null);
      assert.equal(await db.PointQuality.findByPk(c.quality.id), null);
    },
  );
}
