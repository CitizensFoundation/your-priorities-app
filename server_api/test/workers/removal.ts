import assert from "node:assert/strict";
import type { WorkerFixture } from "./index.js";
import { deletionFixture } from "./deletion.js";

export async function checkRemoval(fixture: WorkerFixture) {
  const { ctx, db, user } = fixture;
  await ctx.test(
    "removing admins, promoters or members does not delete contributions",
    async () => {
      const { domain, community, group, author, post, vote, run } =
        await deletionFixture(fixture, "role");
      const ids = {
        userIds: [author.id],
        groupId: group.id,
        communityId: community.id,
        domainId: domain.id,
      };
      await domain.addDomainAdmin(author);
      await community.addCommunityAdmin(author);
      await community.addCommunityPromoter(author);
      await group.addGroupAdmin(author);
      await group.addGroupPromoter(author);
      await group.addGroupUser(author);
      await assert.rejects(
        run({
          ...ids,
          type: "remove-many-group-users",
          userIds: [author.id, "bogus"],
        }),
        /Invalid userId/,
      );
      for (const type of [
        "remove-many-domain-admins",
        "remove-many-community-admins",
        "remove-many-community-promoters",
        "remove-many-group-admins",
        "remove-many-group-promoters",
      ] as const)
        await run({ ...ids, type });
      assert.equal(await domain.hasDomainAdmin(author), false);
      assert.equal(await community.hasCommunityAdmin(author), false);
      assert.equal(await community.hasCommunityPromoter(author), false);
      assert.equal(await group.hasGroupAdmin(author), false);
      assert.equal(await group.hasGroupPromoter(author), false);
      assert.equal(await group.hasGroupUser(author), true);
      await run({ ...ids, type: "remove-many-group-users" });
      assert.equal(await group.hasGroupUser(author), false);
      assert.equal((await post.reload()).deleted, false);
      assert.equal((await vote.reload()).deleted, false);
    },
  );
  await ctx.test(
    "bulk removal respects domain boundaries and recounts surviving members, posts, points and votes",
    async () => {
      const { client, domain, community, group, author, post, run } =
        await deletionFixture(fixture, "scope");
      const unrelated = await db.Post.create({
        ...client,
        name: "Outside",
        description: "Test",
        content_type: 0,
        status: "published",
        user_id: author.id,
        group_id: fixture.group.id,
      });
      const kept = await db.Post.create({
        ...client,
        name: "Remaining",
        description: "Test",
        content_type: 0,
        status: "published",
        user_id: user.id,
        group_id: group.id,
        counter_endorsements_down: 1,
      });
      const point = await db.Point.create({
        ...client,
        user_id: user.id,
        group_id: group.id,
        post_id: kept.id,
        content: "Remaining",
        value: 1,
        status: "published",
      });
      await db.Endorsement.create({
        ...client,
        user_id: author.id,
        post_id: kept.id,
        value: -1,
        status: "active",
      });
      await domain.addDomainUsers([user, author]);
      await community.addCommunityUsers([user, author]);
      await group.addGroupUsers([user, author]);
      await run({
        type: "remove-many-domain-users-and-delete-content",
        domainId: domain.id,
        userIds: [author.id, String(author.id)],
      });
      assert.equal(await domain.hasDomainUser(author), false);
      assert.equal(await community.hasCommunityUser(author), false);
      assert.equal(await group.hasGroupUser(author), false);
      for (const row of [group, community, domain])
        assert.partialDeepStrictEqual((await row.reload()).toJSON(), {
          counter_users: 1,
          counter_posts: 1,
          counter_points: 1,
        });
      assert.equal((await unrelated.reload()).deleted, false);
      assert.equal((await kept.reload()).counter_endorsements_down, 0);
      assert.equal((await point.reload()).deleted, false);
      assert.equal(await db.Post.findByPk(post.id), null);
    },
  );
  await ctx.test(
    "endorsement transfer and removal do not double-decrement post counters on retry",
    async () => {
      const linked = await db.User.create({ name: "Linked", status: "active" });
      const { post, vote, author, run } = await deletionFixture(
        fixture,
        "transfer",
      );
      await run({
        type: "move-user-endorsements",
        fromUserId: author.id,
        toUserId: linked.id,
      });
      assert.equal((await vote.reload()).user_id, linked.id);
      await run({
        type: "move-user-endorsements",
        fromUserId: linked.id,
        toUserId: author.id,
      });
      for (let i = 0; i < 2; i++)
        await run({ type: "delete-user-endorsements", userId: author.id });
      assert.equal((await post.reload()).counter_endorsements_up, 0);
      assert.equal(await db.Endorsement.findByPk(vote.id), null);
    },
  );
  await ctx.test(
    "account removal reassigns collection ownership and hides only the departing user's content",
    async () => {
      const { author, group, community, post, point, run } =
        await deletionFixture(fixture, "depart");
      await group.update({ user_id: author.id });
      await community.update({ user_id: author.id });
      await author.update({ deleted: true });
      await run({ type: "delete-user-content", userId: author.id });
      const { anonymousSystemUser } =
        await import("../../src/services/utils/get_anonymous_system_user.js");
      const anonymous = await anonymousSystemUser();
      assert.equal((await group.reload()).user_id, anonymous.id);
      assert.equal((await community.reload()).user_id, anonymous.id);
      assert.equal((await db.Post.unscoped().findByPk(post.id))?.deleted, true);
      assert.equal((await point.reload()).deleted, false);
      assert.equal(point.counter_quality_down, 0);
    },
  );
}
