import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { overlap } from "../workers/overlap.js";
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
  for (const waitingOn of ["post", "reply"] as const) {
    await ctx.test(
      "community edits lock the " +
        waitingOn +
        " before its collections and exclude a transferred group",
      async () => {
        const source = await deletionFixture(fixture, "edit-" + waitingOn);
        const target = await deletionFixture(fixture, "elsewhere-" + waitingOn);
        const id = String(source.community.id);
        await overlap(
          db,
          async (transaction) => {
            const lock = { transaction, lock: transaction.LOCK.UPDATE };
            if (waitingOn === "post")
              await db.Post.findByPk(source.post.id, lock);
            else await db.Point.findByPk(source.point.id, lock);
          },
          async () => {
            if (waitingOn === "post")
              assert.equal(
                await setOfficialStatusOnAllPostsForCommunity(db, [id, "8"]),
                0,
              );
            else
              assert.deepEqual(
                await setNewUserForContentOfCommunity(db, [
                  id,
                  String(target.author.id),
                ]),
                { posts: 0, postRevisions: 0, points: 0, pointRevisions: 0 },
              );
          },
          async (transaction) => {
            const options = {
              transaction,
              lock: transaction.LOCK.NO_KEY_UPDATE,
              skipLocked: true,
            };
            assert.ok(await db.Group.findByPk(source.group.id, options));
            assert.ok(
              await db.Community.findByPk(source.community.id, options),
            );
            await source.group.update(
              { community_id: target.community.id },
              { transaction },
            );
          },
        );
        assert.notEqual((await source.post.reload()).official_status, 8);
        assert.equal(source.post.user_id, source.author.id);
        assert.equal((await source.point.reload()).user_id, user.id);
      },
    );
  }
  await ctx.test(
    "community edits retry when a discussion arrives before the group lock",
    async () => {
      const target = await deletionFixture(fixture, "incoming-discussion");
      const source = await deletionFixture(fixture, "arriving-discussion");
      await overlap(
        db,
        (transaction) =>
          db.Group.findByPk(target.group.id, {
            lock: transaction.LOCK.NO_KEY_UPDATE,
            transaction,
          }),
        async () => {
          assert.equal(
            await setOfficialStatusOnAllPostsForCommunity(db, [
              String(target.community.id),
              "4",
            ]),
            2,
          );
        },
        (transaction) =>
          source.post.update({ group_id: target.group.id }, { transaction }),
      );
      for (const post of [target.post, source.post])
        assert.equal((await post.reload()).official_status, 4);
    },
  );
  await ctx.test(
    "community edits retry when an empty folder leaves during the post scan",
    async () => {
      const source = await deletionFixture(fixture, "leaving-folder");
      const folder = await db.Group.create({
        name: "Moving",
        access: 0,
        is_group_folder: true,
        community_id: source.community.id,
      });
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(source.post.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        async () => {
          assert.equal(
            await setOfficialStatusOnAllPostsForCommunity(db, [
              String(source.community.id),
              "3",
            ]),
            1,
          );
        },
        (transaction) =>
          folder.update(
            { community_id: fixture.community.id },
            { transaction },
          ),
      );
      assert.equal((await source.post.reload()).official_status, 3);
    },
  );
  await ctx.test(
    "a hidden community cannot receive an edit after the discussion locks are acquired",
    async () => {
      const { post, community } = await deletionFixture(
        fixture,
        "hidden-community",
      );
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(post.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () =>
          assert.rejects(
            setOfficialStatusOnAllPostsForCommunity(db, [
              String(community.id),
              "7",
            ]),
            /Community not found/,
          ),
        (transaction) => community.update({ deleted: true }, { transaction }),
      );
      assert.equal((await post.reload()).official_status, 0);
    },
  );
  await ctx.test(
    "community author edits lock all post batches before any replies",
    async () => {
      const { post, point, group, community, client, author } =
        await deletionFixture(fixture, "many-posts");
      const posts = await db.Post.bulkCreate(
        Array.from({ length: 500 }, (_, index) => ({
          ...client,
          group_id: group.id,
          user_id: author.id,
          name: "Post " + index,
          description: "",
          status: "published",
          content_type: 0,
        })),
      );
      const last = posts[posts.length - 1];
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(last.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        async () => {
          assert.deepEqual(
            await setNewUserForContentOfCommunity(db, [
              String(community.id),
              String(user.id),
            ]),
            { posts: 501, postRevisions: 0, points: 1, pointRevisions: 0 },
          );
        },
        async (transaction) => {
          assert.ok(
            await db.Point.findByPk(point.id, {
              transaction,
              lock: transaction.LOCK.UPDATE,
              skipLocked: true,
            }),
          );
        },
      );
      for (const row of [post, last])
        assert.equal((await row.reload()).user_id, user.id);
    },
  );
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
      const blocked = await db.Post.create({
        ...client,
        group_id: post.group_id,
        user_id: author.id,
        name: "Blocked",
        description: "",
        content_type: 0,
        status: "blocked",
      });
      const hiddenReply = await db.Point.create({
        ...client,
        user_id: user.id,
        post_id: blocked.id,
        group_id: post.group_id,
        status: "published",
        value: 1,
        content: "Hidden by its parent",
      });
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
      assert.equal((await hiddenReply.reload()).user_id, user.id);
      assert.equal((await foreign.reload()).user_id, user.id);
      assert.equal(
        (await db.PostRevision.unscoped().findByPk(deleted.id))?.user_id,
        author.id,
      );
    },
  );
}
