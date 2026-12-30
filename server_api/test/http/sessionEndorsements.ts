import assert from "node:assert/strict";
import {
  countGroupVotes,
  getSessionEndorsements,
} from "../../src/utils/sessionEndorsements.js";
import type { HttpFixture } from "../backendHttp.js";
import { deletionFixture } from "../workers/deletion.js";

export async function checkSessionEndorsements(fixture: HttpFixture) {
  const { ctx, db, user } = fixture;
  await ctx.test(
    "private sessions and vote limits agree on pending ideas, including legacy group settings",
    async () => {
      const { group, post, author, client, community } = await deletionFixture(
        fixture,
        "session-allowance",
      );
      const legacy = await db.Group.create({
        name: "Legacy moderation",
        access: 0,
        community_id: community.id,
        configuration: { allPostsBlockedByDefault: true },
      });
      const base = {
        ...client,
        name: "Submission",
        description: "",
        status: "blocked",
        user_id: user.id,
        group_id: group.id,
        content_type: db.Post.CONTENT_IDEA,
      };
      const submissions = await db.Post.bulkCreate([
        { ...base, data: { submittedBlocked: true } },
        { ...base, group_id: legacy.id },
        { ...base, group_id: legacy.id, status: "published" },
        { ...base, group_id: legacy.id, status: "published" },
        // Neither the allowance nor the session should include the rows below.
        base,
        { ...base, user_id: author.id, data: { submittedBlocked: true } },
        { ...base, deleted: true, data: { submittedBlocked: true } },
        { ...base, deleted: true, status: "published" },
        {
          ...base,
          status_changed_at: new Date(),
          data: { submittedBlocked: true },
        },
        { ...base, group_id: legacy.id, content_type: db.Post.CONTENT_SURVEY },
        { ...base, group_id: legacy.id, status_changed_at: new Date() },
      ]);
      const [marked, earlier, down, deletedVote] = submissions;
      await db.Endorsement.bulkCreate(
        [post, ...submissions].map((row) => ({
          ...client,
          status: "active",
          user_id: user.id,
          post_id: row.id,
          value: row === down ? -3 : 2,
          deleted: row === deletedVote,
        })),
      );
      const session = async (privateSession: boolean) => {
        const votes = await getSessionEndorsements(db, user.id, privateSession);
        return votes
          .filter((vote) =>
            [group.id, legacy.id].includes(vote.Post?.group_id ?? 0),
          )
          .map((vote) => [vote.post_id, vote.Post?.group_id, vote.value])
          .sort(([a], [b]) => (a ?? 0) - (b ?? 0));
      };
      assert.deepEqual(await session(true), [
        [post.id, group.id, 1],
        [marked.id, group.id, 1],
        [earlier.id, legacy.id, 1],
        [down.id, legacy.id, -1],
      ]);
      assert.deepEqual(await session(false), [
        [post.id, group.id, 1],
        [down.id, legacy.id, -1],
      ]);
      await db.sequelize.transaction(async (transaction) => {
        const count = (groupId: number, userId = user.id) =>
          countGroupVotes(db, userId, groupId, transaction);
        assert.equal(await count(group.id), 2);
        assert.equal(await count(legacy.id), 1);
        assert.equal(await count(group.id, author.id), 1);
        // A quota check must use its caller's transaction.
        await marked.update({ status_changed_at: new Date() }, { transaction });
        assert.equal(await count(group.id), 1);
        await legacy.update({ configuration: {} }, { transaction });
        assert.equal(await count(legacy.id), 0);
      });
      assert.deepEqual(await session(true), await session(false));
    },
  );
}
