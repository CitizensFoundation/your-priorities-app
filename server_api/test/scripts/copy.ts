import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { copyCommunityOneGroupToDomainNoUsersNoEndorsements } from "../../src/scripts/cloning/copyCommunityOneGroupToDomainNoUsersNoEndorsements.js";
import { copyCommunityToDomainNoUsersNoEndorsements } from "../../src/scripts/cloning/copyCommunityToDomainNoUsersNoEndorsements.js";
import { copyCommunityToDomainWithEverything } from "../../src/scripts/cloning/copyCommunityToDomainWithEverything.js";
import { copyCommunityToDomainWithOnlyGroups } from "../../src/scripts/cloning/copyCommunityToDomainWithOnlyGroups.js";
import { copyPostWithOutAnyVotingOrActivities } from "../../src/scripts/cloning/copyPostWithOutAnyVotingOrActivities.js";

export async function checkCopyCommands(fixture: WorkerFixture) {
  const { ctx, db } = fixture;
  await ctx.test(
    "copy command arguments select one group, structure, full data or a post without votes",
    async () => {
      const { community, group, post, author } = await deletionFixture(
        fixture,
        "copy-commands",
      );
      const domain = String(fixture.domain.id);
      const source = String(community.id);
      const original = String(group.id);
      await db.Group.create({
        community_id: community.id,
        name: "Extra group",
        user_id: author.id,
        access: 0,
      });
      const groups = async (id: number) =>
        db.Group.findAll({
          where: { community_id: id },
          order: [["id", "asc"]],
        });
      const only = await copyCommunityOneGroupToDomainNoUsersNoEndorsements(
        db,
        [source, original, domain],
      );
      assert.equal((await groups(only)).length, 1);
      const copied = await copyCommunityToDomainNoUsersNoEndorsements(db, [
        source,
        domain,
      ]);
      const copiedGroups = await groups(copied);
      assert.equal(copiedGroups.length, 2);
      const idea = await db.Post.findOne({
        where: { group_id: copiedGroups[0].id },
      });
      assert.ok(idea);
      assert.equal(
        await db.Endorsement.count({ where: { post_id: idea.id } }),
        0,
      );
      const structure = await copyCommunityToDomainWithOnlyGroups(db, [
        source,
        domain,
      ]);
      const emptyGroups = await groups(structure);
      assert.equal(emptyGroups.length, 2);
      assert.equal(
        await db.Post.count({
          where: { group_id: emptyGroups.map((group) => group.id) },
        }),
        0,
      );
      const full = await copyCommunityToDomainWithEverything(db, [
        source,
        domain,
      ]);
      const [first] = await groups(full);
      const target = await db.Post.findOne({ where: { group_id: first.id } });
      assert.ok(target);
      assert.equal(
        await db.Endorsement.count({ where: { post_id: target.id } }),
        1,
      );
      const duplicate = await copyPostWithOutAnyVotingOrActivities(db, [
        String(post.id),
        String(first.id),
      ]);
      assert.equal(await db.Point.count({ where: { post_id: duplicate } }), 1);
      assert.equal(
        await db.Endorsement.count({ where: { post_id: duplicate } }),
        0,
      );
      assert.equal(
        await db.AcActivity.count({ where: { post_id: duplicate } }),
        0,
      );
      await assert.rejects(
        copyCommunityOneGroupToDomainNoUsersNoEndorsements(db, [
          source,
          String(first.id),
          domain,
        ]),
        /outside source community/,
      );
    },
  );
}
