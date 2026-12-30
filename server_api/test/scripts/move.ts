import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { overlap, waitForBlock } from "../workers/overlap.js";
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
    "folder transfers recheck children under lock and leave the entire subtree in its community",
    async () => {
      const { group, community, point, activity } = await deletionFixture(
        fixture,
        "transfer-children",
      );
      const { community: target } = await deletionFixture(
        fixture,
        "transfer-target",
      );
      const folder = {
        is_group_folder: true,
        community_id: community.id,
        access: 0,
      };
      const root = await db.Group.create({
        ...folder,
        name: "Transferring root",
      });
      const nested = await db.Group.create({ ...folder, name: "New child" });
      await group.update({ in_group_folder_id: nested.id });
      const move = () =>
        moveGroupToCommunity(db, [String(root.id), String(target.id)]);
      await overlap(
        db,
        (transaction) =>
          db.Group.findByPk(root.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          }),
        () => assert.rejects(move(), /folder.*child|nonempty folder/i),
        (transaction) =>
          nested.update({ in_group_folder_id: root.id }, { transaction }),
      );
      await assert.rejects(move(), /folder.*child|nonempty folder/i);
      await moveGroupToCommunity(db, [String(root.id), String(community.id)]);
      for (const row of [root, nested, group, activity])
        assert.equal((await row.reload()).community_id, community.id);
      assert.equal((await point.reload()).group_id, group.id);
      assert.equal(nested.in_group_folder_id, root.id);
      assert.equal(group.in_group_folder_id, nested.id);
      await nested.update({ deleted: true });
      await assert.rejects(move(), /folder.*child/i);
      await nested.update({ deleted: false, in_group_folder_id: null });
      await move();
      assert.equal((await root.reload()).community_id, target.id);
    },
  );
  await ctx.test(
    "the shared news placeholder cannot be transferred, even with stories in several domains",
    async () => {
      const { hiddenPointGroup } =
        await import("../../src/services/engine/notifications/deliveryFilter.js");
      const left = await deletionFixture(fixture, "shared-news-left");
      const right = await deletionFixture(fixture, "shared-news-right");
      const [shared] = await db.Group.findOrCreate({
        where: { name: hiddenPointGroup, community_id: null },
        defaults: { name: hiddenPointGroup, access: 0 },
      });
      const stories = [];
      for (const { client, community, domain, author } of [left, right]) {
        const location = {
          group_id: shared.id,
          community_id: community.id,
          domain_id: domain.id,
        };
        const point = await db.Point.create({
          ...client,
          ...location,
          content_type: db.Point.CONTENT_NEWS_STORY,
          value: 0,
          content: "Community news",
          user_id: author.id,
          status: "published",
        });
        const activity = await db.AcActivity.create({
          ...location,
          point_id: point.id,
          type: "activity.point.newsStory.new",
          user_id: author.id,
          status: "active",
          access: 0,
        });
        stories.push({ location, point, activity });
      }
      await assert.rejects(
        moveGroupToCommunity(db, [
          String(shared.id),
          String(right.community.id),
        ]),
        /shared news/i,
      );
      assert.equal((await shared.reload()).community_id, null);
      for (const { location, point, activity } of stories) {
        assert.partialDeepStrictEqual(
          (await point.reload()).dataValues,
          location,
        );
        assert.partialDeepStrictEqual(
          (await activity.reload()).dataValues,
          location,
        );
      }
      await left.group.update({ name: hiddenPointGroup });
      await moveGroupToCommunity(db, [
        String(left.group.id),
        String(right.community.id),
      ]);
      assert.equal(
        (await left.group.reload()).community_id,
        right.community.id,
      );
      assert.equal((await left.point.reload()).domain_id, right.domain.id);
    },
  );

  await ctx.test(
    "a transfer rechecks the shared news identity under the group lock",
    async () => {
      const source = await deletionFixture(fixture, "pending-placeholder");
      const target = await deletionFixture(fixture, "placeholder-owner");
      const { hiddenPointGroup } =
        await import("../../src/services/engine/notifications/deliveryFilter.js");
      await overlap(
        db,
        (transaction) =>
          source.group.update(
            { name: hiddenPointGroup, community_id: null },
            { transaction },
          ),
        () =>
          assert.rejects(
            moveGroupToCommunity(db, [
              String(source.group.id),
              String(target.community.id),
            ]),
            /shared news/i,
          ),
      );
      assert.equal((await source.group.reload()).community_id, null);
      assert.equal(
        (await source.activity.reload()).community_id,
        source.community.id,
      );
    },
  );
  await ctx.test(
    "a CSV move reselects siblings that arrived while waiting for a community",
    async (t) => {
      const source = await deletionFixture(fixture, "moving-post");
      const target = await deletionFixture(fixture, "receiving-post");
      const sibling = await deletionFixture(fixture, "incoming-sibling");
      await sibling.group.update({ counter_posts: 9, counter_points: 9 });
      const file = await inputFile(
        t,
        `post,group\n${source.post.id},${target.group.id}`,
      );
      await overlap(
        db,
        (transaction) =>
          db.Community.findByPk(target.community.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          }),
        () => movePostsToGroupsRecountGroupFromUrl(db, [file]),
        (transaction) =>
          sibling.group.update(
            { community_id: target.community.id },
            { transaction },
          ),
      );
      assert.equal((await source.post.reload()).group_id, target.group.id);
      for (const [row, total] of [
        [source.community, 0],
        [target.group, 2],
        [sibling.group, 1],
        [target.community, 3],
      ] as const) {
        await row.reload();
        assert.equal(row.counter_posts, total, row.name);
        assert.equal(row.counter_points, total, row.name);
      }
    },
  );
  await ctx.test(
    "repeated sibling arrivals roll back the entire CSV move after three attempts",
    async (t) => {
      const source = await deletionFixture(fixture, "batch-unstable-source");
      const target = await deletionFixture(fixture, "batch-unstable-target");
      const sibling = await deletionFixture(fixture, "batch-unstable-sibling");
      const file = await inputFile(
        t,
        `post,group\n${source.post.id},${target.group.id}`,
      );
      const hook = "changeBatchSiblings";
      let attempts = 0;
      db.Community.addHook("afterFind", hook, async (_, options) => {
        if (!options.lock) return;
        const { transaction } = options;
        assert.ok(transaction);
        attempts++;
        await db.Group.update(
          { community_id: target.community.id },
          { where: { id: sibling.group.id }, transaction },
        );
      });
      try {
        await assert.rejects(
          movePostsToGroupsRecountGroupFromUrl(db, [file]),
          /Retry the command/,
        );
      } finally {
        db.Community.removeHook("afterFind", hook);
      }
      assert.equal(attempts, 3);
      assert.equal(
        (await sibling.group.reload()).community_id,
        sibling.community.id,
      );
      for (const row of [source.post, source.point, source.activity])
        assert.equal((await row.reload()).group_id, source.group.id);
    },
  );
  await ctx.test(
    "batch moves wait for posts before locking a shared destination for recount",
    async (t) => {
      const first = await deletionFixture(fixture, "move-lock-first");
      const second = await deletionFixture(fixture, "move-lock-second");
      const target = await deletionFixture(fixture, "move-lock-target");
      const file = async (id: number) =>
        inputFile(t, `post,group\n${id},${target.group.id}`);
      const left = await file(first.post.id);
      const right = await file(second.post.id);
      const move = (path: string) =>
        movePostsToGroupsRecountGroupFromUrl(db, [path]);
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(first.post.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () => move(left),
        async (transaction) => {
          await db.sequelize.query("SET LOCAL lock_timeout = '750ms'", {
            transaction,
          });
          await db.Group.findByPk(target.group.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          });
        },
      );
      await movePostToGroup(db, [
        String(first.post.id),
        String(first.group.id),
      ]);
      await Promise.all([move(left), move(right)]);
      for (const row of [target.group, target.community]) {
        await row.reload();
        assert.equal(row.counter_posts, 3);
        assert.equal(row.counter_points, 3);
      }
    },
  );
  await ctx.test(
    "the CSV recount refreshes source and destination folders through their roots",
    async (t) => {
      const source = await deletionFixture(fixture, "folder-source");
      const target = await deletionFixture(fixture, "folder-destination");
      const path = async ({ community, group }: typeof source) => {
        const base = {
          community_id: community.id,
          access: 0,
          is_group_folder: true,
          counter_points: 1,
          counter_posts: 1,
          counter_users: 7,
        };
        const root = await db.Group.create({ ...base, name: "Root" });
        const child = await db.Group.create({
          ...base,
          name: "Nested folder",
          in_group_folder_id: root.id,
        });
        await group.update({ in_group_folder_id: child.id });
        return [child, root];
      };
      const from = await path(source);
      const to = await path(target);
      const file = await inputFile(
        t,
        `post,group\n${source.post.id},${target.group.id}`,
      );
      // Waiting for an ancestor must not hold the community lock needed
      // by an ordinary membership recount in the same tree.
      await overlap(
        db,
        (transaction) =>
          db.Group.findByPk(to[1].id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          }),
        () => movePostsToGroupsRecountGroupFromUrl(db, [file]),
        async (transaction) => {
          const available = await db.Community.findAll({
            attributes: ["id"],
            where: { id: [source.community.id, target.community.id] },
            lock: transaction.LOCK.NO_KEY_UPDATE,
            skipLocked: true,
            transaction,
          });
          assert.equal(available.length, 2);
        },
      );
      for (const [folders, expected] of [
        [from, 0],
        [to, 2],
      ] as const) {
        for (const folder of folders) {
          await folder.reload();
          assert.equal(folder.counter_posts, expected, folder.name);
          assert.equal(folder.counter_points, expected, folder.name);
          assert.equal(folder.counter_users, 7);
        }
      }
    },
  );
  await ctx.test(
    "moves clear source categories and move blocked replies without changing deleted replies",
    async () => {
      const a = await deletionFixture(fixture, "move-blocked");
      const b = await deletionFixture(fixture, "move-blocked-target");
      const category = await db.Category.create({
        group_id: a.group.id,
        name: "Original",
        description: "Source only",
      });
      await a.post.update({ category_id: category.id });
      const fields = {
        community_id: a.community.id,
        domain_id: a.domain.id,
        group_id: a.group.id,
      };
      await a.point.update({ ...fields, status: "blocked" });
      const deleted = await db.Point.create({
        ...a.client,
        ...fields,
        post_id: a.post.id,
        user_id: a.author.id,
        content: "Removed",
        value: 1,
        status: "published",
        deleted: true,
      });
      const move = (groupId: number) =>
        movePostToGroup(db, [String(a.post.id), String(groupId)]);
      const folder = await db.Group.create({
        name: "Folder",
        community_id: b.community.id,
        access: 0,
        is_group_folder: true,
      });
      await assert.rejects(move(folder.id), /folder/i);
      assert.equal((await a.post.reload()).group_id, a.group.id);
      await move(a.group.id);
      assert.equal((await a.post.reload()).category_id, category.id);
      await move(b.group.id);
      const reply = await db.Point.unscoped().findByPk(a.point.id, {
        rejectOnEmpty: true,
      });
      assert.partialDeepStrictEqual(reply.toJSON(), {
        status: "blocked",
        group_id: b.group.id,
        community_id: b.community.id,
        domain_id: b.domain.id,
      });
      assert.equal((await a.post.reload()).category_id, null);
      assert.equal(
        (await db.Point.unscoped().findByPk(deleted.id))?.group_id,
        a.group.id,
      );
      await reply.update({ status: "published" });
      assert.equal((await db.Point.findByPk(a.point.id))?.group_id, b.group.id);
    },
  );
  await ctx.test(
    "an arriving reply makes a collection move release the group before locking the new reply",
    async () => {
      const source = await deletionFixture(fixture, "move-late-reply");
      const target = await deletionFixture(fixture, "move-late-to");
      const group_id = source.group.id;
      let moving: Promise<unknown>;
      let pointId = 0;
      await overlap(
        db,
        async (transaction) => {
          await db.sequelize.transaction(async (parent) => {
            await db.Group.findByPk(group_id, {
              transaction: parent,
              lock: parent.LOCK.NO_KEY_UPDATE,
            });
            moving = moveGroupToCommunity(db, [
              String(group_id),
              String(target.community.id),
            ]);
            await waitForBlock(db, parent, moving);
            // A committed reply that was absent from the first selection
            // is now being edited by a writer that needs the group next.
            const point = await db.Point.create({
              ...source.client,
              content: "New reply",
              value: 1,
              group_id,
              post_id: source.post.id,
              user_id: source.author.id,
              status: "published",
            });
            pointId = point.id;
            await db.Point.findByPk(point.id, {
              transaction,
              lock: transaction.LOCK.UPDATE,
            });
          });
        },
        () => moving,
        async (transaction) => {
          const available = await db.Group.findAll({
            where: { id: group_id },
            attributes: ["id"],
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
            skipLocked: true,
          });
          assert.equal(available.length, 1);
        },
      );
      assert.equal(
        (await db.Point.findByPk(pointId))?.community_id,
        target.community.id,
      );
    },
  );
  await ctx.test(
    "continuous changes stop the move after three attempts and roll back each parent update",
    async () => {
      const source = await deletionFixture(fixture, "move-unstable");
      const target = await deletionFixture(fixture, "move-unstable-to");
      const group_id = source.group.id;
      const hook = "changeMoveSelection";
      let attempts = 0;
      db.Group.addHook("afterUpdate", hook, async (_, options) => {
        attempts++;
        await db.Point.create(
          {
            ...source.client,
            group_id,
            post_id: source.post.id,
            user_id: source.author.id,
            content: "Changed selection",
            status: "published",
            value: 1,
          },
          { transaction: options.transaction },
        );
      });
      try {
        await assert.rejects(
          moveGroupToCommunity(db, [
            String(group_id),
            String(target.community.id),
          ]),
          /Retry the command/,
        );
      } finally {
        db.Group.removeHook("afterUpdate", hook);
      }
      assert.equal(attempts, 3);
      assert.equal(
        (await source.group.reload()).community_id,
        source.community.id,
      );
      assert.equal(await db.Point.count({ where: { group_id } }), 1);
      assert.equal(
        (await source.activity.reload()).community_id,
        source.community.id,
      );
    },
  );
  await ctx.test(
    "moving a group refreshes content and distinct members through all its former folders",
    async () => {
      const a = await deletionFixture(fixture, "moving-from-folder");
      const b = await deletionFixture(fixture, "new-community");
      const base = { access: 0, community_id: a.community.id };
      const root = await db.Group.create({
        ...base,
        name: "Root",
        is_group_folder: true,
        counter_posts: 9,
        counter_points: 18,
        counter_users: 4,
      });
      const folder = await db.Group.create({
        ...base,
        name: "Nested",
        is_group_folder: true,
        in_group_folder_id: root.id,
        counter_posts: 7,
        counter_points: 10,
        counter_users: 3,
      });
      const remaining = await db.Group.create({
        ...base,
        name: "Remaining",
        in_group_folder_id: folder.id,
        counter_posts: 3,
        counter_points: 4,
      });
      const sibling = await db.Group.create({
        ...base,
        name: "Sibling",
        in_group_folder_id: root.id,
        counter_posts: 2,
        counter_points: 8,
      });
      const third = await db.User.create({
        name: "Sibling member",
        status: "active",
      });
      await a.group.update({
        in_group_folder_id: folder.id,
        counter_posts: 4,
        counter_points: 6,
      });
      await a.group.addGroupUsers([a.author, fixture.user]);
      await remaining.addGroupUsers([fixture.user, b.author]);
      await sibling.addGroupUsers([fixture.user, third]);
      await overlap(
        db,
        (transaction) =>
          db.Group.findByPk(folder.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          }),
        () =>
          moveGroupToCommunity(db, [
            String(a.group.id),
            String(b.community.id),
          ]),
        async (transaction) => {
          // A recount holding the folder can still acquire the community.
          assert.ok(
            await db.Community.findByPk(b.community.id, {
              transaction,
              lock: transaction.LOCK.NO_KEY_UPDATE,
              skipLocked: true,
            }),
          );
        },
      );
      assert.equal((await a.group.reload()).in_group_folder_id, null);
      assert.equal(a.group.community_id, b.community.id);
      assert.ok(await a.group.hasGroupUser(a.author));
      assert.partialDeepStrictEqual((await folder.reload()).toJSON(), {
        counter_posts: 3,
        counter_points: 4,
        counter_users: 2,
      });
      assert.partialDeepStrictEqual((await root.reload()).toJSON(), {
        counter_posts: 5,
        counter_points: 12,
        counter_users: 3,
      });
    },
  );
  await ctx.test(
    "a community move ignores stale community keys on another group's discussions, news and feed ranges",
    async () => {
      const { hiddenPointGroup } =
        await import("../../src/services/engine/notifications/deliveryFilter.js");
      const a = await deletionFixture(fixture, "move-stale");
      const [shared] = await db.Group.findOrCreate({
        where: { name: hiddenPointGroup, community_id: null },
        defaults: { name: hiddenPointGroup, access: 0 },
      });
      // The legacy group move changed only the parent, leaving every child
      // with the previous community and domain.
      await a.group.update({ community_id: fixture.community.id });
      const old = { community_id: a.community.id, domain_id: a.domain.id };
      await a.point.update(old);
      const news = {
        ...a.client,
        ...old,
        content: "News",
        content_type: db.Point.CONTENT_NEWS_STORY,
        value: 0,
        status: "published",
        user_id: a.author.id,
      };
      const stale = await db.Point.create({ ...news, group_id: a.group.id });
      const owned = await db.Point.create({ ...news, group_id: shared.id });
      const ungrouped = await db.Point.create({ ...news, group_id: null });
      const at = new Date("2022-02-25T00:00:00Z");
      const event = {
        ...old,
        user_id: a.author.id,
        type: "activity.point.newsStory.new",
        access: 0,
        status: "active",
      };
      const staleEvent = await db.AcActivity.create({
        ...event,
        point_id: stale.id,
        group_id: a.group.id,
        created_at: at,
      });
      const ownedEvent = await db.AcActivity.create({
        ...event,
        point_id: owned.id,
        group_id: shared.id,
      });
      const ungroupedEvent = await db.AcActivity.create({
        ...event,
        point_id: ungrouped.id,
      });
      const staleReplyEvent = await db.AcActivity.create({
        ...event,
        point_id: a.point.id,
        created_at: at,
      });
      const notification = {
        type: "newsFeed.from.notification.should",
        user_id: a.author.id,
        latest_activity_at: at,
      };
      // The foreign item's location is already correct. Following its
      // activity's stale keys would put it back in the wrong community.
      const foreignItems = await db.AcNewsFeedItem.bulkCreate(
        [staleEvent, staleReplyEvent].map((activity) => ({
          ...notification,
          group_id: a.group.id,
          community_id: fixture.community.id,
          domain_id: fixture.domain.id,
          ac_activity_id: activity.id,
        })),
      );
      const direct = {
        ...notification,
        ...old,
        group_id: shared.id,
        ac_activity_id: ownedEvent.id,
      };
      const movedItem = await db.AcNewsFeedItem.create(direct);
      const removedItem = await db.AcNewsFeedItem.create({
        ...direct,
        deleted: true,
      });
      const saved = await db.AcNewsFeedProcessedRange.create({
        user_id: a.author.id,
        domain_id: a.domain.id,
        oldest_activity_at: at,
        latest_activity_at: at,
      });
      await moveCommunityToDomain(db, [
        String(a.community.id),
        String(fixture.domain.id),
      ]);
      for (const row of [
        a.point,
        a.activity,
        stale,
        staleEvent,
        staleReplyEvent,
      ])
        assert.equal((await row.reload()).domain_id, a.domain.id);
      for (const row of [
        owned,
        ownedEvent,
        ungrouped,
        ungroupedEvent,
        movedItem,
      ])
        assert.equal((await row.reload()).domain_id, fixture.domain.id);
      for (const item of foreignItems) {
        assert.equal((await item.reload()).community_id, fixture.community.id);
        assert.equal(item.domain_id, fixture.domain.id);
      }
      const deleted = await db.AcNewsFeedItem.unscoped().findByPk(
        removedItem.id,
        {
          rejectOnEmpty: true,
        },
      );
      assert.equal(deleted.deleted, true);
      assert.equal(deleted.domain_id, a.domain.id);
      assert.ok(await db.AcNewsFeedProcessedRange.findByPk(saved.id));
    },
  );
  await ctx.test(
    "community moves lock and relocate replies owned only through their group",
    async () => {
      const a = await deletionFixture(fixture, "move-indirect");
      const b = await deletionFixture(fixture, "move-indirect-to");
      assert.equal(a.point.community_id, null);
      const base = {
        ...a.client,
        group_id: a.group.id,
        user_id: a.author.id,
        value: -1,
        domain_id: a.domain.id,
        status: "blocked",
        post_id: a.post.id,
        content: "Unpublished reply",
      };
      const hidden = await db.Point.create(base);
      const removed = await db.Point.create({ ...base, deleted: true });
      const direct = await db.Point.create({
        ...base,
        group_id: null,
        community_id: a.community.id,
        post_id: null,
      });
      await overlap(
        db,
        (transaction) =>
          db.Point.findByPk(a.point.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () =>
          moveCommunityToDomain(db, [
            String(a.community.id),
            String(b.domain.id),
          ]),
        async (transaction) => {
          const free = await db.Community.findAll({
            attributes: ["id"],
            where: { id: a.community.id },
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
            skipLocked: true,
          });
          assert.equal(free.length, 1);
        },
      );
      for (const point of [a.point, hidden, direct]) {
        const row = await db.Point.unscoped().findByPk(point.id, {
          rejectOnEmpty: true,
        });
        assert.equal(row.domain_id, b.domain.id);
        assert.equal(row.community_id, a.community.id);
        assert.equal(row.status, point.status);
      }
      assert.equal(
        (await db.Point.unscoped().findByPk(removed.id))?.domain_id,
        a.domain.id,
      );
      assert.equal((await b.point.reload()).domain_id, null);
    },
  );
  await ctx.test(
    "a collection transfer rechecks the exact ungrouped replies after their posts trade groups",
    async () => {
      const source = await deletionFixture(fixture, "legacy-swap");
      const other = await deletionFixture(fixture, "legacy-swap-other");
      for (const item of [source, other]) {
        await item.point.update({ group_id: null });
        await item.activity.update({ group_id: null });
      }
      await overlap(
        db,
        (transaction) =>
          db.Point.findByPk(source.point.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () =>
          moveGroupToCommunity(db, [
            String(source.group.id),
            String(other.community.id),
          ]),
        async (transaction) => {
          await source.post.update(
            { group_id: other.group.id },
            { transaction },
          );
          await other.post.update(
            { group_id: source.group.id },
            { transaction },
          );
        },
      );
      assert.equal((await source.point.reload()).group_id, null);
      assert.equal((await source.activity.reload()).group_id, null);
      const expected = {
        group_id: source.group.id,
        community_id: other.community.id,
        domain_id: other.domain.id,
      };
      for (const row of [other.point, other.activity])
        assert.partialDeepStrictEqual((await row.reload()).toJSON(), expected);
    },
  );

  for (const moving of ["group", "community"] as const) {
    const relocate = (id: number, to: number) =>
      moving === "group"
        ? moveGroupToCommunity(db, [String(id), String(to)])
        : moveCommunityToDomain(db, [String(id), String(to)]);
    await ctx.test(
      moving +
        " moves follow the current post when discussion group keys conflict",
      async () => {
        const a = await deletionFixture(fixture, "ownership-" + moving);
        const other = await deletionFixture(fixture, "elsewhere-" + moving);
        const to = await deletionFixture(fixture, "new-owner-" + moving);
        const old = {
          group_id: a.group.id,
          community_id: a.community.id,
          domain_id: a.domain.id,
        };
        const foreign = {
          group_id: other.group.id,
          community_id: other.community.id,
          domain_id: other.domain.id,
        };
        const at = new Date("2020-07-07T09:00:00Z");
        const notification = {
          user_id: fixture.user.id,
          type: "newsFeed.from.notification.should",
        };
        // Both discussions have replies left behind by earlier moves.
        // The explicit post also takes precedence over a conflicting point.
        await other.point.update({ ...old, status: "blocked" });
        await other.activity.update({
          ...old,
          point_id: a.point.id,
          status: "inactive",
        });
        const pointOnly = await db.AcActivity.create({
          ...old,
          type: "activity.point.new",
          status: "active",
          access: 0,
          point_id: other.point.id,
          user_id: other.author.id,
          created_at: at,
        });
        const untouched = await db.AcNewsFeedItem.bulkCreate(
          [other.activity, pointOnly].map((event) => ({
            ...notification,
            ...foreign,
            ac_activity_id: event.id,
            latest_activity_at: event.created_at,
          })),
        );
        const outside = await db.AcNewsFeedProcessedRange.create({
          user_id: fixture.user.id,
          domain_id: to.domain.id,
          oldest_activity_at: at,
          latest_activity_at: at,
        });
        await a.post.update({ status: "blocked" });
        await a.point.update({ ...foreign, status: "blocked" });
        await a.activity.update({ ...foreign, post_id: null });
        const [postEvent, standalone] = await db.AcActivity.bulkCreate([
          {
            ...foreign,
            post_id: a.post.id,
            point_id: other.point.id,
            user_id: a.author.id,
            type: "activity.point.new",
            access: 0,
            status: "active",
          },
          {
            ...old,
            user_id: a.author.id,
            type: "activity.group.new",
            access: 0,
            status: "active",
          },
        ]);
        const direct = await db.AcNewsFeedItem.create({
          ...notification,
          ...foreign,
          ac_activity_id: a.activity.id,
          latest_activity_at: a.activity.created_at,
        });
        await relocate(
          moving === "group" ? a.group.id : a.community.id,
          moving === "group" ? to.community.id : to.domain.id,
        );
        const point = (id: number) =>
          db.Point.unscoped().findByPk(id, { rejectOnEmpty: true });
        const event = await db.AcActivity.unscoped().findByPk(
          other.activity.id,
          {
            rejectOnEmpty: true,
          },
        );
        for (const row of [
          await point(other.point.id),
          event,
          await pointOnly.reload(),
        ])
          assert.partialDeepStrictEqual(row.toJSON(), old);
        for (const item of untouched)
          assert.partialDeepStrictEqual(
            (await item.reload()).toJSON(),
            foreign,
          );
        assert.ok(await db.AcNewsFeedProcessedRange.findByPk(outside.id));
        const expected = {
          group_id: a.group.id,
          community_id: moving === "group" ? to.community.id : a.community.id,
          domain_id: to.domain.id,
        };
        for (const row of [
          await point(a.point.id),
          await a.activity.reload(),
          await direct.reload(),
          await postEvent.reload(),
          await standalone.reload(),
        ])
          assert.partialDeepStrictEqual(row.toJSON(), expected);
      },
    );
    await ctx.test(
      moving +
        " moves recover activities linked only by a reply and reopen their feeds",
      async () => {
        const a = await deletionFixture(fixture, "point-link-" + moving);
        const b = await deletionFixture(fixture, "point-link-dest-" + moving);
        // Exercise both an explicit point group and a key repaired from its post.
        await a.point.update({
          status: "blocked",
          group_id: moving === "group" ? a.group.id : null,
        });
        const legacy = {
          group_id: null,
          post_id: null,
          community_id: a.community.id,
          domain_id: a.domain.id,
        };
        await a.activity.update({ ...legacy, status: "inactive" });
        const item = await db.AcNewsFeedItem.create({
          ...legacy,
          user_id: fixture.user.id,
          ac_activity_id: a.activity.id,
          type: "newsFeed.from.notification.should",
          latest_activity_at: a.activity.created_at,
        });
        const expected = {
          group_id: a.group.id,
          community_id: moving === "group" ? b.community.id : a.community.id,
          domain_id: b.domain.id,
        };
        const interval = {
          user_id: fixture.user.id,
          oldest_activity_at: a.activity.created_at,
          latest_activity_at: a.activity.created_at,
        };
        const affected = await db.AcNewsFeedProcessedRange.bulkCreate([
          { ...interval, group_id: expected.group_id },
          { ...interval, community_id: expected.community_id },
          { ...interval, domain_id: expected.domain_id },
        ]);
        // A stale point link must not override an explicit post in another group.
        await b.activity.update({ group_id: null, point_id: a.point.id });
        await relocate(
          moving === "group" ? a.group.id : a.community.id,
          moving === "group" ? b.community.id : b.domain.id,
        );
        const activity = await db.AcActivity.unscoped().findByPk(a.activity.id);
        assert.partialDeepStrictEqual(activity?.toJSON(), {
          ...expected,
          post_id: null,
          point_id: a.point.id,
          status: "inactive",
        });
        assert.partialDeepStrictEqual((await item.reload()).toJSON(), expected);
        assert.equal(
          await db.AcNewsFeedProcessedRange.count({
            where: { id: affected.map((row) => row.id) },
          }),
          0,
        );
        assert.equal((await b.activity.reload()).group_id, null);
      },
    );
    await ctx.test(
      moving +
        " moves recover missing group keys from current posts and reopen the affected feeds",
      async () => {
        const a = await deletionFixture(fixture, "legacy-" + moving);
        const b = await deletionFixture(fixture, "legacy-dest-" + moving);
        const foreign = await deletionFixture(
          fixture,
          "legacy-foreign-" + moving,
        );
        const sibling = await deletionFixture(
          fixture,
          "legacy-sibling-" + moving,
        );
        await sibling.group.update({ community_id: a.community.id });
        const legacy = {
          group_id: null,
          community_id: a.community.id,
          domain_id: a.domain.id,
        };
        const at = new Date("2021-03-01T12:00:00Z");
        // The same stale community ID must never move another group's discussion.
        for (const item of [a, sibling, foreign]) {
          await item.point.update({ ...legacy, status: "blocked" });
          await item.activity.update(legacy);
        }
        // A normal activity in the same group keeps its existing group range.
        await db.AcActivity.create({
          ...legacy,
          group_id: a.group.id,
          post_id: a.post.id,
          created_at: at,
          user_id: a.author.id,
          type: "activity.post.new",
          access: 0,
          status: "active",
        });
        const deleted = await db.AcActivity.create({
          ...legacy,
          post_id: a.post.id,
          user_id: a.author.id,
          type: "activity.point.new",
          access: 0,
          status: "active",
          deleted: true,
        });
        const item = await db.AcNewsFeedItem.create({
          ...legacy,
          user_id: fixture.user.id,
          ac_activity_id: a.activity.id,
          post_id: a.post.id,
          type: "newsFeed.from.notification.should",
          latest_activity_at: a.activity.created_at,
        });
        const community_id =
          moving === "group" ? b.community.id : a.community.id;
        const expected = {
          group_id: a.group.id,
          community_id,
          domain_id: b.domain.id,
        };
        const interval = {
          user_id: fixture.user.id,
          oldest_activity_at: a.activity.created_at,
          latest_activity_at: a.activity.created_at,
        };
        const affected = await db.AcNewsFeedProcessedRange.bulkCreate([
          { ...interval, group_id: a.group.id },
          { ...interval, community_id },
          { ...interval, domain_id: b.domain.id },
        ]);
        const outside = await db.AcNewsFeedProcessedRange.create({
          ...interval,
          group_id: a.group.id,
          oldest_activity_at: at,
          latest_activity_at: at,
        });
        await relocate(
          moving === "group" ? a.group.id : a.community.id,
          moving === "group" ? b.community.id : b.domain.id,
        );
        const point = await db.Point.unscoped().findByPk(a.point.id, {
          rejectOnEmpty: true,
        });
        assert.partialDeepStrictEqual(point.toJSON(), {
          ...expected,
          status: "blocked",
        });
        for (const row of [a.activity, item])
          assert.partialDeepStrictEqual(
            (await row.reload()).toJSON(),
            expected,
          );
        assert.equal(
          await db.AcNewsFeedProcessedRange.count({
            where: { id: affected.map((row) => row.id) },
          }),
          0,
        );
        assert.ok(await db.AcNewsFeedProcessedRange.findByPk(outside.id));
        const siblingLocation =
          moving === "group"
            ? legacy
            : { ...expected, group_id: sibling.group.id };
        assert.partialDeepStrictEqual(
          (await db.Point.unscoped().findByPk(sibling.point.id))?.toJSON(),
          siblingLocation,
        );
        assert.partialDeepStrictEqual(
          (await sibling.activity.reload()).toJSON(),
          siblingLocation,
        );
        assert.partialDeepStrictEqual(
          (await db.Point.unscoped().findByPk(foreign.point.id))?.toJSON(),
          legacy,
        );
        assert.partialDeepStrictEqual(
          (await foreign.activity.reload()).toJSON(),
          legacy,
        );
        assert.partialDeepStrictEqual(
          (await db.AcActivity.unscoped().findByPk(deleted.id))?.toJSON(),
          { ...legacy, deleted: true },
        );
      },
    );
    await ctx.test(
      moving +
        " moves lock ungrouped replies on hidden posts before locking collections",
      async () => {
        const a = await deletionFixture(fixture, "lock-legacy-" + moving);
        const b = await deletionFixture(fixture, "lock-legacy-dest-" + moving);
        await a.post.update({ status: "blocked" });
        const legacy = { group_id: null, community_id: null, domain_id: null };
        await a.point.update(legacy);
        await a.activity.update({ ...legacy, status: "inactive" });
        await overlap(
          db,
          (transaction) =>
            db.Point.findByPk(a.point.id, {
              transaction,
              lock: transaction.LOCK.UPDATE,
            }),
          () =>
            relocate(
              moving === "group" ? a.group.id : a.community.id,
              moving === "group" ? b.community.id : b.domain.id,
            ),
          async (transaction) => {
            const free = await db.Group.findByPk(a.group.id, {
              transaction,
              lock: transaction.LOCK.NO_KEY_UPDATE,
              skipLocked: true,
            });
            assert.ok(free);
          },
        );
        const location = {
          group_id: a.group.id,
          community_id: moving === "group" ? b.community.id : a.community.id,
          domain_id: b.domain.id,
        };
        assert.partialDeepStrictEqual(
          (await a.point.reload()).toJSON(),
          location,
        );
        assert.partialDeepStrictEqual(
          (await db.AcActivity.unscoped().findByPk(a.activity.id))?.toJSON(),
          { ...location, status: "inactive" },
        );
      },
    );
    await ctx.test(
      moving +
        " moves carry blocked points and inactive activities but leave deleted content behind",
      async () => {
        const a = await deletionFixture(fixture, "move-hidden-" + moving);
        const b = await deletionFixture(fixture, "move-hidden-to-" + moving);
        const fields = {
          community_id: a.community.id,
          domain_id: a.domain.id,
          group_id: a.group.id,
        };
        await a.point.update({ ...fields, status: "blocked" });
        await a.activity.update({ status: "inactive" });
        const removedPoint = await db.Point.create({
          ...fields,
          ...a.client,
          user_id: a.author.id,
          post_id: a.post.id,
          status: "published",
          value: 1,
          content: "Removed",
          deleted: true,
        });
        const removedActivity = await db.AcActivity.create({
          ...fields,
          user_id: a.author.id,
          post_id: a.post.id,
          access: 0,
          status: "active",
          type: "activity.point.new",
          deleted: true,
        });
        await overlap(
          db,
          (transaction) =>
            db.Point.unscoped().findByPk(a.point.id, {
              transaction,
              lock: transaction.LOCK.UPDATE,
            }),
          () =>
            relocate(
              moving === "group" ? a.group.id : a.community.id,
              moving === "group" ? b.community.id : b.domain.id,
            ),
          async (transaction) => {
            // A concurrent removal must still be able to take its parent locks.
            const options = {
              transaction,
              lock: transaction.LOCK.NO_KEY_UPDATE,
              skipLocked: true,
              attributes: ["id"] as const,
            };
            assert.equal(
              (
                await db.Group.findAll({
                  ...options,
                  where: { id: a.group.id },
                })
              ).length,
              1,
            );
            assert.equal(
              (
                await db.Community.findAll({
                  ...options,
                  where: { id: a.community.id },
                })
              ).length,
              1,
            );
          },
        );
        const target = {
          ...fields,
          domain_id: b.domain.id,
          community_id: moving === "group" ? b.community.id : a.community.id,
        };
        const point = await db.Point.unscoped().findByPk(a.point.id, {
          rejectOnEmpty: true,
        });
        const activity = await db.AcActivity.unscoped().findByPk(
          a.activity.id,
          { rejectOnEmpty: true },
        );
        assert.partialDeepStrictEqual(point.toJSON(), {
          ...target,
          status: "blocked",
          deleted: false,
        });
        assert.partialDeepStrictEqual(activity.toJSON(), {
          ...target,
          status: "inactive",
          deleted: false,
        });
        assert.partialDeepStrictEqual(
          (await db.Point.unscoped().findByPk(removedPoint.id))?.toJSON(),
          { ...fields, deleted: true },
        );
        assert.partialDeepStrictEqual(
          (
            await db.AcActivity.unscoped().findByPk(removedActivity.id)
          )?.toJSON(),
          { ...fields, deleted: true },
        );
      },
    );
    await ctx.test(
      moving +
        " moves wait for destination feed saves and invalidate only matching ranges",
      async () => {
        const { lockFeedRanges } =
          await import("../../src/services/engine/news_feeds/feedRanges.js");
        const a = await deletionFixture(fixture, "move-feed-" + moving);
        const b = await deletionFixture(fixture, "move-feed-to-" + moving);
        // Standalone stories have no post ID.
        const time = new Date("2021-06-07T12:00:00Z");
        const story = {
          type: "activity.point.newsStory.new",
          status: "active",
          user_id: a.author.id,
          access: 0,
          community_id: a.community.id,
          domain_id: a.domain.id,
          group_id: a.group.id,
        };
        await db.AcActivity.create({ ...story, created_at: time });
        const old = new Date("2020-01-01");
        await db.AcActivity.create({
          ...story,
          created_at: old,
          deleted: true,
        });
        const dest =
          moving === "group"
            ? { community_id: b.community.id }
            : { domain_id: b.domain.id };
        const interval = {
          user_id: a.author.id,
          oldest_activity_at: time,
          latest_activity_at: time,
        };
        const preserved = await db.AcNewsFeedProcessedRange.bulkCreate([
          { ...interval, group_id: a.group.id },
          { ...interval, community_id: a.community.id },
          {
            ...interval,
            ...dest,
            latest_activity_at: old,
            oldest_activity_at: old,
          },
        ]);
        const domainRange = await db.AcNewsFeedProcessedRange.create({
          ...interval,
          domain_id: b.domain.id,
        });
        await overlap(
          db,
          (transaction) => lockFeedRanges([dest], "save", transaction),
          () =>
            relocate(
              moving === "group" ? a.group.id : a.community.id,
              moving === "group" ? b.community.id : b.domain.id,
            ),
          async (transaction) => {
            await db.AcNewsFeedProcessedRange.create(
              { ...interval, user_id: fixture.user.id, ...dest },
              { transaction },
            );
          },
        );
        assert.equal(
          await db.AcNewsFeedProcessedRange.findByPk(domainRange.id),
          null,
        );
        assert.equal(
          await db.AcNewsFeedProcessedRange.count({
            where: { ...dest, user_id: fixture.user.id },
          }),
          0,
        );
        assert.equal(
          await db.AcNewsFeedProcessedRange.count({
            where: { id: preserved.map(({ id }) => id) },
          }),
          preserved.length,
        );
      },
    );
  }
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
    "restoring a cleared group without posts restores its stories, comments, revisions and votes only",
    async () => {
      const other = await deletionFixture(fixture, "restore-news");
      const group = await db.Group.create({
        name: "Standalone news",
        community_id: other.community.id,
        access: 0,
      });
      const fields = {
        ...other.client,
        user_id: other.author.id,
        group_id: group.id,
        value: 0,
        status: "published",
        content: "Story",
        content_type: db.Point.CONTENT_NEWS_STORY,
      };
      const story = await db.Point.create(fields);
      const comment = await db.Point.create({
        ...fields,
        parent_point_id: story.id,
        content_type: db.Point.CONTENT_COMMENT,
        content: "Reply",
      });
      const outside = await db.Point.create({
        ...fields,
        group_id: other.group.id,
        deleted: true,
      });
      const blocked = await db.Point.create({
        ...fields,
        status: "blocked",
        deleted: true,
      });
      const dependency = {
        ...other.client,
        point_id: comment.id,
        user_id: other.author.id,
        value: 1,
        status: "active",
      };
      const revision = await db.PointRevision.create({
        ...dependency,
        content: comment.content,
      });
      const quality = await db.PointQuality.create(dependency);
      await group.update({ deleted: true });
      await other.run({ type: "delete-group-content", groupId: group.id });
      const checkDeleted = async () => {
        assert.equal(await db.Group.findByPk(group.id), null);
        assert.equal(await db.Point.findByPk(story.id), null);
        assert.equal(await db.Point.findByPk(comment.id), null);
        assert.equal(await db.PointRevision.findByPk(revision.id), null);
        assert.equal(await db.PointQuality.findByPk(quality.id), null);
      };
      await checkDeleted();
      const fail = "restoreRevisionFailure";
      db.PointRevision.addHook("afterBulkUpdate", fail, () => {
        throw new Error("Could not restore revisions");
      });
      try {
        await assert.rejects(
          undeleteGroupAndAllContent(db, [String(group.id)]),
          /Could not restore revisions/,
        );
      } finally {
        db.PointRevision.removeHook("afterBulkUpdate", fail);
      }
      await checkDeleted();
      const result = await undeleteGroupAndAllContent(db, [String(group.id)]);
      assert.deepEqual(result, { posts: 0, points: 3 });
      assert.ok(await db.Group.findByPk(group.id));
      assert.ok(await db.Point.findByPk(story.id));
      assert.equal(
        (await db.Point.findByPk(comment.id))?.parent_point_id,
        story.id,
      );
      assert.ok(await db.PointRevision.findByPk(revision.id));
      assert.ok(await db.PointQuality.findByPk(quality.id));
      assert.equal(
        (await db.Point.unscoped().findByPk(blocked.id))?.status,
        "blocked",
      );
      await undeletePost(db, [String(other.post.id)]);
      assert.equal(
        (await db.Point.unscoped().findByPk(outside.id))?.deleted,
        true,
      );
    },
  );
  for (const waitFor of ["post", "point"] as const) {
    await ctx.test(
      "group restoration waits on the " + waitFor + " before locking the group",
      async () => {
        const { post, point, group } = await deletionFixture(
          fixture,
          "restore-lock-" + waitFor,
        );
        await group.update({ deleted: true });
        await overlap(
          db,
          (transaction) => {
            const lock = { transaction, lock: transaction.LOCK.UPDATE };
            return waitFor === "post"
              ? db.Post.findByPk(post.id, lock)
              : db.Point.findByPk(point.id, lock);
          },
          () => undeleteGroupAndAllContent(db, [String(group.id)]),
          async (transaction) => {
            // A concurrent cleanup that has the discussion can still take its parent.
            assert.ok(
              await db.Group.unscoped().findByPk(group.id, {
                transaction,
                lock: transaction.LOCK.NO_KEY_UPDATE,
                skipLocked: true,
              }),
            );
            await point.update({ deleted: true }, { transaction });
          },
        );
        assert.ok(await db.Group.findByPk(group.id));
        assert.ok(await db.Point.findByPk(point.id));
      },
    );
  }
  for (const incoming of ["post", "standalone point"] as const) {
    await ctx.test(
      "group restoration rechecks an incoming " +
        incoming +
        " after waiting on the group",
      async () => {
        const { post, point, group, community } = await deletionFixture(
          fixture,
          "restore-incoming-" + incoming.replace(" ", "-"),
        );
        const target = await db.Group.create({
          community_id: community.id,
          name: "Restore destination",
          access: 0,
          deleted: true,
        });
        await post.update({ deleted: true });
        await point.update({
          deleted: true,
          ...(incoming === "standalone point" && { post_id: null }),
        });
        await overlap(
          db,
          (transaction) =>
            db.Group.unscoped().findByPk(target.id, {
              transaction,
              lock: transaction.LOCK.NO_KEY_UPDATE,
            }),
          () => undeleteGroupAndAllContent(db, [String(target.id)]),
          async (transaction) => {
            if (incoming === "post")
              await post.update({ group_id: target.id }, { transaction });
            await point.update({ group_id: target.id }, { transaction });
          },
        );
        assert.ok(await db.Point.findByPk(point.id));
        const restored = await db.Post.unscoped().findByPk(post.id, {
          rejectOnEmpty: true,
        });
        assert.equal(restored.deleted, incoming !== "post");
        assert.equal(
          restored.group_id,
          incoming === "post" ? target.id : group.id,
        );
      },
    );
  }
  await ctx.test(
    "restore operations follow only the requested post or group's relationships",
    async () => {
      const a = await deletionFixture(fixture, "restore-one");
      const b = await deletionFixture(fixture, "restore-all");
      const c = await deletionFixture(fixture, "keep-deleted");
      const live = await db.Post.create({
        ...b.client,
        user_id: b.author.id,
        group_id: b.group.id,
        status: "published",
        name: "Still published",
        description: "",
        content_type: db.Post.CONTENT_IDEA,
      });
      const excluded = await db.PostRevision.create({
        post_id: live.id,
        user_id: b.author.id,
        name: "Removed separately",
        description: "",
        deleted: true,
      });
      for (const { post, point, vote, quality, client, author } of [a, b, c]) {
        await db.PostRevision.create({
          post_id: post.id,
          user_id: author.id,
          name: "Former title",
          description: "Earlier text",
          deleted: true,
        });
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
          await db.PostRevision.count({ where: { post_id: post.id } }),
          1,
        );
        assert.equal(
          await db.PointRevision.count({ where: { point_id: point.id } }),
          1,
        );
      }
      assert.equal(await db.Post.findByPk(c.post.id), null);
      assert.equal(await db.PostRevision.findByPk(excluded.id), null);
      assert.equal(
        await db.PostRevision.count({ where: { post_id: c.post.id } }),
        0,
      );
      assert.equal(await db.Endorsement.findByPk(c.vote.id), null);
      assert.equal(await db.PointQuality.findByPk(c.quality.id), null);
    },
  );
}
