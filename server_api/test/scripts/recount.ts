import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { overlap, waitForBlock } from "../workers/overlap.js";
import { moveGroupToCommunity } from "../../src/scripts/moveGroupToCommunity.js";
import { moveCommunityToDomain } from "../../src/scripts/moveCommunityToDomain.js";
import { recountALLCommunityGroupCounts } from "../../src/scripts/recountALLCommunityGroupCounts.js";
import { recountAll } from "../../src/scripts/recountAll.js";
import { recountCommunity } from "../../src/scripts/recountCommunity.js";
import { recountGroup } from "../../src/scripts/recountGroup.js";
import { recountGroupNoUserChange } from "../../src/scripts/recountGroupNoUserChange.js";

import { recountRecursiveCommunities } from "../../src/scripts/recount/recount_recursive_communities.js";

export async function checkRecountCommands(fixture: WorkerFixture) {
  const { db, ctx, user } = fixture;
  const { moderate } =
    await import("../../src/services/engine/moderation/process_moderation_items.js");
  const { refreshCommunity } =
    await import("../../src/utils/contentCounters.js");
  for (const decision of ["block", "approve"] as const) {
    await ctx.test(
      "post deletion waits for reply moderation before counting points (" +
        decision +
        ")",
      async () => {
        const { removePost } =
          await import("../../src/services/engine/content/removeItem.js");
        const { group, community, domain, post, point, client } =
          await deletionFixture(fixture, "moderate-deleting-" + decision);
        if (decision === "approve") await point.update({ status: "blocked" });
        await db.Point.create({
          ...client,
          group_id: group.id,
          user_id: user.id,
          post_id: null,
          content: "Surviving story",
          content_type: db.Point.CONTENT_NEWS_STORY,
          value: 0,
          status: "published",
        });
        const hook = "deleteDuringModeration";
        let removal: Promise<unknown> | undefined;
        db.Point.addHook("afterBulkUpdate", hook, async ({ transaction }) => {
          assert.ok(transaction);
          removal = removePost(post.id);
          await waitForBlock(db, transaction, removal);
        });
        try {
          await moderate(
            { key: "groupId", id: group.id },
            decision,
            [{ modelType: "point", id: point.id }],
            false,
          );
        } finally {
          db.Point.removeHook("afterBulkUpdate", hook);
          await removal;
        }
        assert.equal(await db.Post.findByPk(post.id), null);
        for (const row of [group, community, domain]) {
          assert.equal((await row.reload()).counter_posts, 0);
          assert.equal(row.counter_points, 1);
        }
      },
    );
  }
  await ctx.test(
    "a later blocked revision cannot make a published reply the initial point of a pending submission",
    async () => {
      const { groupContentCounts } =
        await import("../../src/utils/contentCounters.js");
      const { group, post, point, client } = await deletionFixture(
        fixture,
        "pending-later-revision",
      );
      await post.update({
        status: "blocked",
        data: { submittedBlocked: true },
      });
      const revision = {
        ...client,
        point_id: point.id,
        user_id: user.id,
        content: point.content,
        value: 1,
      };
      await db.PointRevision.bulkCreate([
        { ...revision, status: "published" },
        { ...revision, status: "blocked" },
      ]);
      assert.deepEqual(await groupContentCounts(group), {
        counter_posts: 1,
        counter_points: 0,
      });
    },
  );
  for (const next of ["approve post", "remove point"] as const) {
    await ctx.test(
      "an initial point approved before its pending idea stays counted until the next decision (" +
        next +
        ")",
      async () => {
        const { post, point, group, community, domain, client } =
          await deletionFixture(
            fixture,
            "point-first-" + next.replace(" ", "-"),
          );
        const folder = await db.Group.create({
          name: "Parent",
          is_group_folder: true,
          community_id: community.id,
          access: 0,
        });
        await group.update({ in_group_folder_id: folder.id });
        await post.update({
          status: "blocked",
          data: { submittedBlocked: true },
        });
        await point.update({ status: "blocked" });
        const revision = {
          ...client,
          point_id: point.id,
          user_id: user.id,
          content: point.content,
          value: 1,
          status: "blocked",
        };
        await db.PointRevision.bulkCreate([revision, revision]);
        const scope = { key: "groupId", id: group.id } as const;
        const check = async (points: number) => {
          for (const row of [group, folder, community, domain]) {
            await row.reload();
            assert.equal(row.counter_posts, 1, row.name);
            assert.equal(row.counter_points, points, row.name);
          }
        };
        await moderate(
          scope,
          "approve",
          [{ modelType: "point", id: point.id }],
          false,
        );
        assert.equal(await db.Post.findByPk(post.id), null);
        assert.ok(await db.Point.findByPk(point.id));
        await check(1);
        if (next === "approve post") {
          await moderate(
            scope,
            "approve",
            [{ modelType: "post", id: post.id }],
            true,
          );
          await check(1);
        } else {
          const { removePoint } =
            await import("../../src/services/engine/content/removeItem.js");
          await removePoint(point.id);
          await check(0);
          await moderate(
            scope,
            "approve",
            [{ modelType: "post", id: post.id }],
            false,
          );
          await check(0);
          assert.equal((await post.reload()).counter_points, 0);
        }
      },
    );
  }
  for (const [key, bulk] of [
    ["groupId", false],
    ["communityId", true],
    ["domainId", true],
  ] as const) {
    await ctx.test(
      key +
        " moderation recounts a pending idea and first point through nested folders and the domain",
      async () => {
        const { post, point, group, community, domain, client } =
          await deletionFixture(fixture, "review-counts-" + key);
        const totals = {
          counter_posts: 1,
          counter_points: 1,
          counter_users: 11,
        };
        const folder = {
          ...totals,
          is_group_folder: true,
          community_id: community.id,
          access: 0,
        };
        const root = await db.Group.create({ ...folder, name: "Root" });
        const child = await db.Group.create({
          ...folder,
          name: "Child",
          in_group_folder_id: root.id,
        });
        await group.update({ ...totals, in_group_folder_id: child.id });
        await community.update(totals);
        await domain.update(totals);
        await post.update({
          status: "blocked",
          data: { submittedBlocked: true },
        });
        await point.update({ status: "blocked" });
        await db.PointRevision.create({
          ...client,
          point_id: point.id,
          user_id: user.id,
          status: "blocked",
          content: point.content,
          value: 1,
        });
        const scope = {
          key,
          id: {
            groupId: group.id,
            communityId: community.id,
            domainId: domain.id,
          }[key],
        };
        const selection = [{ modelType: "post" as const, id: post.id }];
        const check = async (posts: number, points: number) => {
          for (const row of [group, child, root, community, domain]) {
            await row.reload();
            assert.equal(row.counter_posts, posts, row.name);
            assert.equal(row.counter_points, points, row.name);
            if (!bulk || row === root || row === child || row === domain)
              assert.equal(row.counter_users, 11, row.name);
          }
        };
        await moderate(scope, "block", selection, bulk);
        await check(0, 0);
        await moderate(scope, "approve", selection, bulk);
        await check(1, 0);
        await moderate(
          scope,
          "approve",
          [{ modelType: "point", id: point.id }],
          bulk,
        );
        await check(1, 1);
        await moderate(scope, "delete", selection, bulk);
        await check(0, 0);
      },
    );
  }
  await ctx.test(
    "user moderation follows a legacy reply with no group through its post",
    async () => {
      const { group, community, domain, point } = await deletionFixture(
        fixture,
        "legacy-reply-moderation",
      );
      const totals = { counter_posts: 1, counter_points: 1 };
      await group.update(totals);
      await community.update(totals);
      await domain.update(totals);
      await point.update({ group_id: null });
      await moderate(
        { key: "userId", id: user.id },
        "delete",
        [{ modelType: "point", id: point.id }],
        false,
      );
      for (const row of [group, community, domain]) {
        assert.equal((await row.reload()).counter_posts, 1);
        assert.equal(row.counter_points, 0);
      }
    },
  );
  await ctx.test(
    "a failed domain recount rolls back the decision, counters and approval request",
    async () => {
      const { community, group, post } = await deletionFixture(
        fixture,
        "moderate-rollback",
      );
      await post.update({
        status: "blocked",
        data: { submittedBlocked: true },
      });
      const jobs = fixture.jobs.length;
      const requests = await db.GeneralDataStore.count();
      const hook = "failModerationRecount";
      db.Domain.addHook("beforeUpdate", hook, () => {
        throw new Error("domain failed");
      });
      try {
        await assert.rejects(
          moderate(
            { key: "groupId", id: group.id },
            "approve",
            [{ modelType: "post", id: post.id }],
            false,
          ),
          /domain failed/,
        );
      } finally {
        db.Domain.removeHook("beforeUpdate", hook);
      }
      const current = await db.Post.unscoped().findByPk(post.id, {
        rejectOnEmpty: true,
      });
      assert.equal(current.status, "blocked");
      assert.equal(current.status_changed_at, null);
      assert.equal((await group.reload()).counter_posts, 0);
      assert.equal((await community.reload()).counter_posts, 0);
      assert.equal(await db.GeneralDataStore.count(), requests);
      assert.equal(fixture.jobs.length, jobs);
    },
  );
  await ctx.test(
    "moderating a legacy folder post locks ordinary children before the folder",
    async () => {
      const { community, post } = await deletionFixture(
        fixture,
        "moderation-legacy-folder",
      );
      const base = { community_id: community.id, access: 0 };
      const folder = await db.Group.create({
        ...base,
        name: "Older folder",
        is_group_folder: true,
      });
      const leaf = await db.Group.create({
        ...base,
        name: "Newer child",
        in_group_folder_id: folder.id,
      });
      await post.update({ group_id: folder.id });
      await overlap(
        db,
        (transaction) =>
          db.Group.findByPk(leaf.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          }),
        () =>
          moderate(
            { key: "groupId", id: folder.id },
            "block",
            [{ modelType: "post", id: post.id }],
            true,
          ),
        async (transaction) => {
          assert.ok(
            await db.Group.findByPk(folder.id, {
              transaction,
              lock: transaction.LOCK.NO_KEY_UPDATE,
              skipLocked: true,
            }),
          );
        },
      );
      assert.equal(await db.Post.findByPk(post.id), null);
    },
  );
  await ctx.test(
    "bulk moderation waits for folders before locking their community",
    async () => {
      const { community, group, post } = await deletionFixture(
        fixture,
        "moderation-folder-lock",
      );
      const folder = await db.Group.create({
        name: "Blocked folder",
        is_group_folder: true,
        access: 0,
        community_id: community.id,
        counter_posts: 1,
      });
      await group.update({ in_group_folder_id: folder.id });
      await overlap(
        db,
        (transaction) =>
          db.Group.findByPk(folder.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          }),
        () =>
          moderate(
            { key: "communityId", id: community.id },
            "block",
            [{ modelType: "post", id: post.id }],
            true,
          ),
        async (transaction) => {
          assert.ok(
            await db.Community.findByPk(community.id, {
              transaction,
              lock: transaction.LOCK.NO_KEY_UPDATE,
              skipLocked: true,
            }),
          );
        },
      );
      assert.equal((await folder.reload()).counter_posts, 0);
    },
  );
  await ctx.test(
    "legacy submissions count once while a moderator's block stays excluded",
    async () => {
      const { community, group, post, client } = await deletionFixture(
        fixture,
        "legacy-pending",
      );
      await group.update({ configuration: { allPostsBlockedByDefault: true } });
      const common = {
        ...client,
        group_id: group.id,
        user_id: user.id,
        status: "blocked",
      };
      const pending = await db.Post.create({
        ...common,
        name: "Awaiting review",
        description: "",
        content_type: db.Post.CONTENT_IDEA,
      });
      const point = await db.Point.create({
        ...common,
        post_id: pending.id,
        content: "First point",
        value: 1,
      });
      const revision = {
        ...client,
        user_id: user.id,
        point_id: point.id,
        status: "blocked",
        content: point.content,
        value: 1,
      };
      await db.PointRevision.bulkCreate([revision, revision]);
      await db.Post.create({
        ...common,
        name: "Survey",
        description: "",
        content_type: db.Post.CONTENT_SURVEY,
      });
      const check = async () => {
        await group.reload();
        assert.equal(group.counter_posts, 2);
        assert.equal(group.counter_points, 1);
        assert.equal(await db.Post.count({ where: { group_id: group.id } }), 0);
      };
      await moderate(
        { key: "groupId", id: group.id },
        "block",
        [{ modelType: "post", id: post.id }],
        true,
      );
      await check();
      await recountGroup(db, [String(group.id)]);
      await check();
      await recountGroupNoUserChange(db, [String(group.id)]);
      await check();
      await recountCommunity(db, [String(community.id)]);
      await check();
      assert.equal((await community.reload()).counter_posts, 2);
      assert.equal(community.counter_points, 1);
      await moderate(
        { key: "groupId", id: group.id },
        "block",
        [{ modelType: "post", id: pending.id }],
        true,
      );
      assert.equal((await group.reload()).counter_posts, 1);
      assert.equal(group.counter_points, 0);
    },
  );

  for (const [key, modelType, bulk] of [
    ["communityId", "post", true],
    ["communityId", "point", false],
    ["domainId", "post", false],
    ["domainId", "point", true],
  ] as const) {
    await ctx.test(
      (key === "communityId" ? "community" : "domain") +
        " moderation rechecks ownership after waiting for a " +
        modelType +
        " lock",
      async () => {
        const slug = key + "-" + modelType;
        const source = await deletionFixture(fixture, "review-" + slug);
        const target = await deletionFixture(fixture, "moved-" + slug);
        const scope = {
          key,
          id: key === "communityId" ? source.community.id : source.domain.id,
        };
        const approval = modelType === "post";
        if (approval)
          await source.post.update({
            status: "blocked",
            data: { submittedBlocked: true },
          });
        const before = fixture.jobs.length;
        let changed = -1;
        await overlap(
          db,
          async (transaction) => {
            const options = { transaction, lock: transaction.LOCK.UPDATE };
            if (approval)
              await db.Post.unscoped().findByPk(source.post.id, options);
            else await db.Point.findByPk(source.point.id, options);
          },
          async () => {
            changed = await moderate(
              scope,
              approval ? "approve" : "block",
              [{ modelType, id: source[modelType].id }],
              bulk,
            );
          },
          async (transaction) => {
            if (approval) {
              if (key === "communityId")
                await moveGroupToCommunity(db, [
                  String(source.group.id),
                  String(target.community.id),
                ]);
              else
                await moveCommunityToDomain(db, [
                  String(source.community.id),
                  String(target.domain.id),
                ]);
              return;
            }
            // A transfer holds its point locks until the ownership write
            // commits. Make that write on the connection blocking moderation.
            if (key === "communityId")
              await source.group.update(
                { community_id: target.community.id },
                { transaction },
              );
            else
              await source.community.update(
                { domain_id: target.domain.id },
                { transaction },
              );
          },
        );
        assert.equal(changed, 0);
        const post = await db.Post.unscoped().findByPk(source.post.id, {
          rejectOnEmpty: true,
        });
        assert.equal(post.status, approval ? "blocked" : "published");
        assert.equal(post.status_changed_at, null);
        assert.equal((await source.point.reload()).status, "published");
        assert.equal(fixture.jobs.length, before);
      },
    );
  }
  for (const operation of ["maintenance", "moderation", "refreshCommunity"]) {
    await ctx.test(
      operation +
        " recounts a group transferred in while waiting for the community",
      async () => {
        const target = await deletionFixture(fixture, "recount-" + operation);
        const sibling = await deletionFixture(fixture, "incoming-" + operation);
        const communityId = target.community.id;
        const before = fixture.jobs.length;
        const blocking = operation === "moderation";
        await overlap(
          db,
          (transaction) =>
            db.Community.findByPk(communityId, {
              transaction,
              lock: transaction.LOCK.NO_KEY_UPDATE,
            }),
          () => {
            if (blocking)
              return moderate(
                { key: "communityId", id: communityId },
                "block",
                [{ modelType: "post", id: target.post.id }],
                true,
              );
            if (operation === "maintenance")
              return recountCommunity(db, [String(communityId)]);
            return refreshCommunity(communityId);
          },
          (transaction) =>
            sibling.group.update(
              { community_id: communityId },
              { transaction },
            ),
        );
        assert.partialDeepStrictEqual(
          (await target.community.reload()).toJSON(),
          {
            counter_posts: blocking ? 1 : 2,
            counter_points: blocking ? 1 : 2,
            counter_users: blocking ? 2 : 3,
          },
        );
        assert.equal((await sibling.group.reload()).counter_points, 1);
        assert.equal(
          (await target.group.reload()).counter_posts,
          blocking ? 0 : 1,
        );
        assert.equal(fixture.jobs.length - before, blocking ? 2 : 0);
      },
    );
  }
  await ctx.test(
    "repeated group arrivals roll back moderation without queuing follow-up work",
    async () => {
      const target = await deletionFixture(fixture, "unstable-moderation");
      const sibling = await deletionFixture(fixture, "unstable-sibling");
      const before = fixture.jobs.length;
      const hook = "changeModerationSiblings";
      let attempts = 0;
      db.Community.addHook("afterFind", hook, async (_, options) => {
        if (!options.lock) return;
        const { transaction } = options;
        assert.ok(transaction);
        attempts++;
        // Simulate an arrival on every attempt, after the group selection.
        await db.Group.update(
          { community_id: target.community.id },
          { where: { id: sibling.group.id }, transaction },
        );
      });
      try {
        await assert.rejects(
          moderate(
            { key: "groupId", id: target.group.id },
            "block",
            [{ modelType: "post", id: target.post.id }],
            true,
          ),
          /Content kept changing/,
        );
      } finally {
        db.Community.removeHook("afterFind", hook);
      }
      assert.equal(attempts, 3);
      assert.equal((await target.post.reload()).status, "published");
      assert.equal((await target.point.reload()).status, "published");
      assert.equal(
        (await sibling.group.reload()).community_id,
        sibling.community.id,
      );
      assert.equal(fixture.jobs.length, before);
    },
  );
  await ctx.test(
    "community maintenance waits for group recounts before locking their community",
    async () => {
      const { group, community, post } = await deletionFixture(
        fixture,
        "cmd-lock-order",
      );
      await overlap(
        db,
        (transaction) =>
          db.Group.findByPk(group.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          }),
        () => recountCommunity(db, [String(community.id)]),
        async (transaction) => {
          await db.sequelize.query("SET LOCAL lock_timeout = '750ms'", {
            transaction,
          });
          await db.Community.findByPk(community.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          });
          await post.update({ deleted: true }, { transaction });
        },
      );
      assert.equal((await group.reload()).counter_posts, 0);
      assert.equal((await community.reload()).counter_posts, 0);
      await assert.rejects(
        recountCommunity(db, ["2147483647"]),
        /Community not found/,
      );
    },
  );
  for (const waitingOn of ["post", "reply"] as const) {
    await ctx.test(
      "group maintenance waits for a " +
        waitingOn +
        " before taking the group lock",
      async () => {
        const { post, point, group, community } = await deletionFixture(
          fixture,
          "maintenance-" + waitingOn,
        );
        const moved = await db.Group.create({
          name: "Elsewhere",
          community_id: community.id,
          access: 0,
        });
        await overlap(
          db,
          async (transaction) => {
            const options = { transaction, lock: transaction.LOCK.UPDATE };
            if (waitingOn === "post") await db.Post.findByPk(post.id, options);
            else await db.Point.findByPk(point.id, options);
          },
          () => recountGroup(db, [String(group.id)]),
          async (transaction) => {
            const available = await db.Group.findAll({
              where: { id: group.id },
              attributes: ["id"],
              lock: transaction.LOCK.NO_KEY_UPDATE,
              skipLocked: true,
              transaction,
            });
            assert.equal(available.length, 1);
            if (waitingOn === "post") {
              await post.update({ group_id: moved.id }, { transaction });
              await point.update({ group_id: moved.id }, { transaction });
            }
          },
        );
        assert.equal(
          (await group.reload()).counter_posts,
          waitingOn === "post" ? 0 : 1,
        );
      },
    );
  }
  await ctx.test(
    "a group recount includes a discussion moved in while it waited for the group",
    async () => {
      const { post, group, community, point } = await deletionFixture(
        fixture,
        "maintenance-recheck",
      );
      const target = await db.Group.create({
        name: "Target",
        community_id: community.id,
        access: 0,
      });
      await post.update({ counter_points: 7 });
      await point.update({ counter_quality_down: 8 });
      await overlap(
        db,
        (transaction) =>
          db.Group.findByPk(target.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          }),
        () => recountGroupNoUserChange(db, [String(target.id)]),
        async (transaction) => {
          await post.update({ group_id: target.id }, { transaction });
          await point.update({ group_id: target.id }, { transaction });
        },
      );
      assert.equal((await target.reload()).counter_posts, 1);
      assert.equal(target.counter_points, 1);
      assert.equal((await post.reload()).counter_points, 1);
      assert.equal((await point.reload()).counter_quality_down, 1);
      assert.equal((await group.reload()).counter_posts, 0);
    },
  );
  await ctx.test(
    "both group recounts include standalone news, comments and post announcements in addition to debate points",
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
      const news = {
        ...client,
        group_id: group.id,
        status: "published",
        content_type: db.Point.CONTENT_NEWS_STORY,
        content: "News",
        value: 0,
        user_id: user.id,
      };
      await db.Point.create({ ...news, post_id: post.id });
      const story = await db.Point.create({
        ...news,
        counter_quality_up: 5,
        counter_revisions: 6,
      });
      await db.PointRevision.create({
        ...client,
        user_id: user.id,
        point_id: story.id,
        status: "published",
        value: 0,
        content: story.content,
      });
      await db.Point.create({
        ...news,
        parent_point_id: story.id,
        content_type: db.Point.CONTENT_COMMENT,
        content: "Comment",
      });
      await db.Point.create({ ...news, status: "blocked" });
      await db.Point.create({ ...news, deleted: true });
      const blocked = await db.Post.create({
        ...client,
        user_id: user.id,
        group_id: group.id,
        name: "Hidden",
        description: "Post",
        status: "blocked",
        content_type: 0,
      });
      await db.Point.create({ ...news, post_id: blocked.id });
      await recountGroupNoUserChange(db, [groupId]);
      assert.equal((await group.reload()).counter_users, 28);
      assert.equal(group.counter_points, 4);
      assert.equal((await story.reload()).counter_quality_up, 0);
      assert.equal(story.counter_revisions, 1);
      assert.equal((await point.reload()).counter_quality_down, 1);
      assert.equal(point.counter_revisions, 1);
      assert.equal((await post.reload()).counter_endorsements_up, 1);
      assert.equal(post.counter_endorsements_down, 0);
      assert.equal(post.counter_points, 1);
      await group.update({ counter_points: 27 });
      await recountGroup(db, [groupId]);
      assert.equal((await group.reload()).counter_users, 1);
      assert.equal(group.counter_points, 4);
      assert.equal((await post.reload()).counter_points, 1);
      await recountCommunity(db, [String(community.id)]);
      assert.equal((await community.reload()).counter_users, 2);
      assert.equal(community.counter_posts, 1);
      await post.update({ counter_points: 25 });
      await recountAll(db);
      assert.equal((await post.reload()).counter_points, 1);
    },
  );
  await ctx.test(
    "membership and maintenance recounts include legacy null folder flags and exclude folders",
    async () => {
      const { recountMemberships } =
        await import("../../src/services/engine/content/membershipCounters.js");
      const { community, domain, group } = await deletionFixture(
        fixture,
        "null-folder",
      );
      await group.update({ is_group_folder: null });
      await db.Group.create({
        name: "Folder",
        community_id: community.id,
        access: 0,
        is_group_folder: true,
        counter_posts: 90,
        counter_points: 90,
      });
      await db.sequelize.transaction((transaction) =>
        recountMemberships([group.id], [], [], transaction),
      );
      for (const row of [group, community, domain])
        assert.partialDeepStrictEqual((await row.reload()).toJSON(), {
          counter_posts: 1,
          counter_points: 1,
        });
      await group.update({ counter_posts: 42 });
      await recountCommunity(db, [String(community.id)]);
      assert.equal((await group.reload()).counter_posts, 1);
      assert.equal((await community.reload()).counter_posts, 1);
    },
  );
  await ctx.test(
    "sibling moves retain linked totals through the domain without recounting membership",
    async () => {
      const { movePost } =
        await import("../../src/services/engine/posts/movePost.js");
      const { domain, community, group, post } = await deletionFixture(
        fixture,
        "recursive-move",
      );
      const linked = await deletionFixture(fixture, "recursive-neighbor");
      await community.update({
        configuration: { recalculateCountersRecursively: true },
        counter_posts: 6,
        counter_points: 8,
        counter_users: 27,
      });
      await linked.group.update({ counter_posts: 5, counter_points: 7 });
      for (const [from, to] of [
        [community, linked.community],
        [community, linked.community],
        [linked.community, community],
      ])
        await db.Group.create({
          name: "Link",
          access: 0,
          community_id: from.id,
          configuration: { actAsLinkToCommunityId: to.id },
          counter_posts: 100,
        });
      const destination = await db.Group.create({
        name: "Sibling",
        access: 0,
        community_id: community.id,
        is_group_folder: null,
      });
      await db.sequelize.transaction((transaction) =>
        movePost(
          post,
          {
            group_id: destination.id,
            community_id: community.id,
            domain_id: domain.id,
          },
          transaction,
        ),
      );
      assert.equal((await group.reload()).counter_posts, 0);
      assert.equal((await destination.reload()).counter_posts, 1);
      for (const row of [community, domain])
        assert.partialDeepStrictEqual((await row.reload()).toJSON(), {
          counter_posts: 6,
          counter_points: 8,
        });
      assert.equal(community.counter_users, 27);
      await recountCommunity(db, [String(community.id)]);
      assert.equal((await community.reload()).counter_posts, 6);
      assert.equal(community.counter_points, 8);
    },
  );
  await ctx.test(
    "CSV moves refresh linked destinations before totaling recursive roots",
    async () => {
      const { movePosts } = await import("../../src/scripts/movePosts.js");
      const source = await deletionFixture(fixture, "recursive-csv");
      const target = await deletionFixture(fixture, "linked-csv");
      await source.community.update({
        configuration: { recalculateCountersRecursively: true },
      });
      await db.Group.create({
        name: "Link",
        access: 0,
        community_id: source.community.id,
        configuration: { actAsLinkToCommunityId: String(target.community.id) },
      });
      await target.group.update({ is_group_folder: null });
      await movePosts(
        db,
        [{ id: source.post.id, group_id: target.group.id }],
        true,
      );
      for (const { community } of [source, target])
        assert.partialDeepStrictEqual((await community.reload()).toJSON(), {
          counter_posts: 2,
          counter_points: 2,
        });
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
