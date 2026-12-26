import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { changeCommunityGroupcount } from "../../src/scripts/changeCommunityGroupcount.js";
import { changeCommunityPostCount } from "../../src/scripts/changeCommunityPostCount.js";
import { changeGroupPostCount } from "../../src/scripts/changeGroupPostCount.js";
import { changeLanguage } from "../../src/scripts/changeLanguage.js";
import { changeOfficalStatus } from "../../src/scripts/changeOfficalStatus.js";
import { resetEnTranslationForGroup } from "../../src/scripts/resetEnTranslationForGroup.js";
import { setNewUserForContentOfCommunity } from "../../src/scripts/setNewUserForContentOfCommunity.js";
import { setOfficialStatusOnAllPostsForCommunity } from "../../src/scripts/setOfficialStatusOnAllPostsForCommunity.js";

export async function checkSettingsCommands(fixture: WorkerFixture) {
  const { ctx, db, user } = fixture;
  await ctx.test(
    "single-record edits validate inputs, preserve zero, and scope language resets",
    async () => {
      const { community, group, post, point } = await deletionFixture(
        fixture,
        "change-counts",
      );
      const cid = String(community.id),
        gid = String(group.id),
        pid = String(post.id);
      await changeCommunityGroupcount(db, [cid, "3"]);
      await changeCommunityPostCount(db, [cid, "0"]);
      await changeGroupPostCount(db, [gid, "5"]);
      await changeOfficalStatus(db, [pid, "0"]);
      assert.equal((await community.reload()).counter_groups, 3);
      assert.equal(community.counter_posts, 0);
      assert.equal((await group.reload()).counter_posts, 5);
      assert.equal((await post.reload()).official_status, 0);
      await assert.rejects(
        changeCommunityPostCount(db, [cid, "-1"]),
        /Invalid/,
      );
      await assert.rejects(changeLanguage(db, ["user", pid, "en"]), /Expected/);
      await changeLanguage(db, ["post", pid, "sv"]);
      await changeLanguage(db, ["point", String(point.id), "sv"]);
      assert.deepEqual(await resetEnTranslationForGroup(db, [gid]), {
        posts: 1,
        points: 0,
      });
      assert.equal((await post.reload()).language, null);
      assert.equal((await point.reload()).language, "sv");
      await changeLanguage(db, ["point", String(point.id), "en"]);
      assert.deepEqual(await resetEnTranslationForGroup(db, [gid]), {
        posts: 0,
        points: 1,
      });
    },
  );
  await ctx.test(
    "community-wide edits follow active parent IDs through revisions",
    async () => {
      const { community, post, point, client, author } = await deletionFixture(
        fixture,
        "change-author",
      );
      const other = await deletionFixture(fixture, "other-author");
      const owner = other.author.id;
      const cid = String(community.id);
      const revision = await db.PostRevision.create({
        post_id: post.id,
        user_id: author.id,
        name: "Old",
        description: "old",
      });
      const comment = await db.PointRevision.create({
        ...client,
        point_id: point.id,
        user_id: user.id,
        content: "Old",
        status: "published",
        value: 1,
      });
      const foreign = await db.PointRevision.create({
        ...client,
        point_id: other.point.id,
        user_id: user.id,
        content: "Other",
        status: "published",
        value: 1,
      });
      const deleted = await db.PostRevision.create({
        post_id: post.id,
        user_id: author.id,
        name: "Deleted",
        description: "old",
        deleted: true,
      });
      assert.equal(
        await setOfficialStatusOnAllPostsForCommunity(db, [cid, "7"]),
        1,
      );
      await assert.rejects(
        setNewUserForContentOfCommunity(db, [cid, "99999999"]),
        /User not found/,
      );
      assert.deepEqual(
        await setNewUserForContentOfCommunity(db, [cid, String(owner)]),
        { posts: 1, postRevisions: 1, points: 1, pointRevisions: 1 },
      );
      for (const row of [post, point, revision, comment])
        assert.equal((await row.reload()).user_id, owner);
      assert.equal(post.official_status, 7);
      assert.notEqual((await other.post.reload()).official_status, 7);
      assert.equal((await other.point.reload()).user_id, user.id);
      assert.equal((await foreign.reload()).user_id, user.id);
      assert.equal(
        (await db.PostRevision.unscoped().findByPk(deleted.id))?.user_id,
        author.id,
      );
    },
  );
}
