import assert from "node:assert/strict";
import { deletionFixture } from "../workers/deletion.js";
import type { WorkerFixture } from "../workers/index.js";
import { deleteAnonNotifications } from "../../src/scripts/cleanups/deleteAnonNotifications.js";
import { deleteYearOldNotifications } from "../../src/scripts/cleanups/deleteYearOldNotifications.js";
import { deleteLinkGroupsWithDeletedCommunities } from "../../src/scripts/cleanups/deleteLinkGroupsWithDeletedCommunities.js";
import { resetAllEndorsementsForGroup } from "../../src/scripts/resetAllEndorsementsForGroup.js";
import { clearAllEndorsementInGroup } from "../../src/scripts/clearAllEndorsementInGroup.js";
import { deleteOldAppActivities } from "../../src/scripts/deleteOldAppActivities.js";
import { deleteAllNewsFeeds } from "../../src/scripts/deleteAllNewsFeeds.js";
import { deleteCategory } from "../../src/scripts/deleteCategory.js";
import { deletePostContactDataForCommunity } from "../../src/scripts/deletePostContactDataForCommunity.js";

export async function checkCleanupCommands(fixture: WorkerFixture) {
  const { ctx, db, user } = fixture;
  await ctx.test(
    "cleanup uses exact batch limits and distinguishes old accounts from old notifications",
    async () => {
      const created_at = new Date("2000-01-01T00:00:00Z");
      const profile_data = { isAnonymousUser: true };
      const anon = await db.User.create({
        name: "Older",
        status: "active",
        profile_data,
        created_at,
      });
      const recent = await db.User.create({
        name: "Newer",
        status: "active",
        profile_data,
      });
      const opts = { type: "retention", priority: 1 };
      const notes = db.AcNotification.unscoped();
      await notes.bulkCreate(
        Array.from({ length: 107 }, () => ({ ...opts, user_id: anon.id })),
      );
      await notes.create({ ...opts, user_id: recent.id });
      await notes.create({ ...opts, user_id: user.id });
      const count = () => notes.count({ where: { type: opts.type } });
      assert.throws(() => deleteAnonNotifications(db, ["1invalid"]), /Invalid/);
      assert.equal(await deleteAnonNotifications(db, ["0"]), 0);
      assert.equal(await deleteAnonNotifications(db, ["103"]), 103);
      assert.equal(await count(), 6);
      assert.equal(await deleteAnonNotifications(db, ["99"]), 4);
      assert.equal(await count(), 2);
      const old = await notes.bulkCreate(
        Array.from({ length: 104 }, () => ({
          ...opts,
          user_id: user.id,
          created_at,
        })),
      );
      assert.equal(await deleteYearOldNotifications(db, ["101"]), 101);
      assert.equal(
        await notes.count({ where: { id: old.map((row) => row.id) } }),
        3,
      );
      assert.equal(await count(), 5);
    },
  );
  await ctx.test(
    "link cleanup only soft deletes missing destinations and respects the limit",
    async () => {
      const { group, community } = await deletionFixture(fixture, "links");
      const add = (id: number | string) =>
        db.Group.create({
          name: "Link",
          community_id: community.id,
          access: 0,
          configuration: { actAsLinkToCommunityId: id },
        });
      const destinations = await db.Community.findAll({ attributes: ["id"] });
      const missing = Math.max(...destinations.map((c) => c.id)) + 1234;
      const broken = [await add(missing), await add(String(missing))];
      const good = await add(String(community.id));
      const untouched = await db.Group.count({
        where: { id: [group.id, good.id] },
      });
      // Older fixtures can have a dangling reference. Process them first.
      const earlier = await db.Group.findAll({
        attributes: ["id", "configuration"],
      });
      const available = new Set(destinations.map((c) => c.id));
      const prior = earlier.filter(
        (g) =>
          g.id < broken[0].id &&
          Number(g.configuration?.actAsLinkToCommunityId) > 0 &&
          !available.has(Number(g.configuration?.actAsLinkToCommunityId)),
      );
      const cap = prior.length + 1;
      assert.equal(
        await deleteLinkGroupsWithDeletedCommunities(db, [String(cap)]),
        cap,
      );
      assert.equal(await db.Group.findByPk(broken[0].id), null);
      assert.ok(await db.Group.findByPk(broken[1].id));
      assert.equal(
        await db.Group.count({ where: { id: [group.id, good.id] } }),
        untouched,
      );
    },
  );
  await ctx.test(
    "published and all-post vote resets preserve other groups and contact cleanup stays within a community",
    async () => {
      const row = await deletionFixture(fixture, "clear");
      const other = await deletionFixture(fixture, "outside-clear");
      const group = String(row.group.id);
      const archived = await db.Post.create({
        ...row.client,
        group_id: row.group.id,
        name: "Archive",
        description: "",
        content_type: 0,
        status: "draft",
      });
      const vote = await db.Endorsement.create({
        ...row.client,
        user_id: user.id,
        post_id: archived.id,
        status: "active",
        value: 1,
      });
      assert.equal(await resetAllEndorsementsForGroup(db, [group]), 1);
      assert.ok(await db.Endorsement.findByPk(vote.id));
      assert.equal((await row.post.reload()).counter_endorsements_up, 0);
      assert.equal(await clearAllEndorsementInGroup(db, [group]), 1);
      assert.equal(await db.Endorsement.findByPk(vote.id), null);
      assert.ok(await db.Endorsement.findByPk(other.vote.id));
      const data = {
        contact: { email: "private@example.invalid" },
        preserved: true,
      };
      for (const post of [row.post, other.post]) await post.update({ data });
      assert.equal(
        await deletePostContactDataForCommunity(db, [String(row.community.id)]),
        1,
      );
      assert.deepEqual((await row.post.reload()).data, {
        contact: {},
        preserved: true,
      });
      assert.deepEqual((await other.post.reload()).data, data);
      const category = await db.Category.create({
        group_id: row.group.id,
        name: "Test",
        description: "",
      });
      assert.equal(await deleteCategory(db, [String(category.id)]), 1);
      assert.ok((await db.Category.unscoped().findByPk(category.id))?.deleted);
    },
  );
  await ctx.test(
    "app activity deletion honors both bounds and news feed cleanup leaves activities in place",
    async () => {
      const records = await db.AcActivity.bulkCreate(
        [
          "activity.fromApp",
          "keep",
          "activity.fromApp",
          "activity.fromApp",
        ].map((type) => ({
          type,
          access: 0,
          user_id: user.id,
          status: "active",
        })),
      );
      assert.equal(
        await deleteOldAppActivities(db, [
          String(records[0].id),
          String(records[2].id),
        ]),
        2,
      );
      const now = new Date();
      await db.AcNewsFeedItem.create({ type: "test", latest_activity_at: now });
      await db.AcNewsFeedProcessedRange.create({
        oldest_activity_at: now,
        latest_activity_at: now,
      });
      await deleteAllNewsFeeds(db);
      assert.equal(await db.AcNewsFeedItem.unscoped().count(), 0);
      assert.equal(await db.AcNewsFeedProcessedRange.unscoped().count(), 0);
      assert.equal(
        await db.AcActivity.count({
          where: { id: records.map((row) => row.id) },
        }),
        2,
      );
    },
  );
}
