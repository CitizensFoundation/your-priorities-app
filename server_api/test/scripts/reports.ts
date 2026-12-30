import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { countCommunity } from "../../src/scripts/countCommunity.js";
import { countCommunityUsers } from "../../src/scripts/countCommunityUsers.js";
import { countDelayedNotifications } from "../../src/scripts/countDelayedNotifications.js";
import { countGroup } from "../../src/scripts/countGroup.js";
import { countUniqueVotersInAGroup } from "../../src/scripts/countUniqueVotersInAGroup.js";
import { showCategoryForGroup } from "../../src/scripts/showCategoryForGroup.js";
import { showOldActivityTypes } from "../../src/scripts/showOldActivityTypes.js";
import { showPostsMissingCategoryForGroup } from "../../src/scripts/showPostsMissingCategoryForGroup.js";
import { showStatuses } from "../../src/scripts/showStatuses.js";
import { showUniqueVotersInCommunity } from "../../src/scripts/showUniqueVotersInCommunity.js";
import { testForEndorsments } from "../../src/scripts/testForEndorsments.js";

export async function checkReportsCommands(fixture: WorkerFixture) {
  const { db, ctx, user } = fixture;
  await ctx.test(
    "counts follow every parent, avoid empty averages and require opt-in for identity details",
    async () => {
      const { post, group, community, client, author, quality } =
        await deletionFixture(fixture, "count-primary");
      const foreign = await deletionFixture(fixture, "count-secondary");
      await quality.update({ value: -3 });
      const gid = String(group.id),
        cid = String(community.id);
      await db.Endorsement.create({
        ...client,
        post_id: post.id,
        user_id: user.id,
        value: -4,
        status: "active",
      });
      await db.Endorsement.create({
        ...client,
        post_id: post.id,
        user_id: foreign.author.id,
        value: 0,
        status: "active",
      });
      const totals = {
        endorsements: { total: 3, positive: 1, negative: 1 },
        points: { total: 1, positive: 1, negative: 0 },
        pointQualities: { total: 1, positive: 0, negative: 1 },
      };
      assert.deepEqual(await countCommunity(db, [cid]), {
        communityId: community.id,
        ...totals,
      });
      assert.deepEqual(await countGroup(db, [gid]), {
        groupId: group.id,
        ...totals,
      });
      assert.deepEqual(await countCommunityUsers(db, [cid]), {
        actions: 6,
        users: 3,
      });
      assert.deepEqual(await countUniqueVotersInAGroup(db, [gid]), {
        votes: 2,
        voters: 2,
        average: 1,
      });
      assert.deepEqual(await countUniqueVotersInAGroup(db, ["99999999"]), {
        votes: 0,
        voters: 0,
        average: 0,
      });
      assert.deepEqual(await showUniqueVotersInCommunity(db, [cid]), {
        votes: 2,
        voters: 2,
        average: 1,
      });
      assert.equal(
        (await showUniqueVotersInCommunity(db, [cid, "--include-identifiers"]))
          .identities?.length,
        2,
      );
      const email = "lookup@example.invalid";
      await author.update({ email });
      assert.deepEqual(
        (await testForEndorsments(db, [email])).map((e) => e.post_id),
        [post.id],
      );
      assert.equal(
        (await testForEndorsments(db, [email, String(foreign.post.id)])).length,
        0,
      );
    },
  );
  await ctx.test(
    "read-only diagnostics return distinct activities, matching categories and actual digest links",
    async () => {
      const { post, group, activity } = await deletionFixture(
        fixture,
        "report-details",
      );
      const gid = String(group.id);
      const category = await db.Category.create({
        name: 'An "Example"',
        description: "category",
        group_id: group.id,
      });
      assert.deepEqual(await showCategoryForGroup(db, [gid]), {
        'an "example"': category.id,
      });
      assert.deepEqual(await showPostsMissingCategoryForGroup(db, [gid]), [
        post.id,
      ]);
      await post.update({ category_id: category.id, official_status: 4 });
      assert.deepEqual(await showPostsMissingCategoryForGroup(db, [gid]), []);
      assert.ok((await showStatuses(db)).some((row) => row.id === post.id));
      const types = await showOldActivityTypes(db);
      assert.ok(types.includes(activity.type));
      assert.equal(types.length, new Set(types).size);
      const note = await db.AcNotification.create({
        type: "report",
        priority: 1,
        user_id: user.id,
      });
      const batch = await db.AcDelayedNotification.create({
        frequency: 4,
        type: note.type,
        user_id: user.id,
        method: 2,
      });
      await batch.addAcNotification(note);
      assert.equal(
        (await countDelayedNotifications(db)).find((row) => row.id === batch.id)
          ?.notifications,
        1,
      );
    },
  );
}
