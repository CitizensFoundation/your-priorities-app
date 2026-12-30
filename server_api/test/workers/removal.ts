import assert from "node:assert/strict";
import { overlap } from "./overlap.js";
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
    "membership recounts preserve nested folder totals and refresh ancestors after removing leaf content",
    async () => {
      const { domain, community, group, author, run } = await deletionFixture(
        fixture,
        "membership-folders",
      );
      const fields = {
        community_id: community.id,
        access: 0,
        is_group_folder: true,
        counter_posts: 1,
        counter_points: 1,
      };
      const root = await db.Group.create({ ...fields, name: "Root" });
      const folder = await db.Group.create({
        ...fields,
        name: "Subfolder",
        in_group_folder_id: root.id,
      });
      await group.update({ in_group_folder_id: folder.id });
      await group.addGroupUsers([user, author]);
      await domain.addDomainUser(user);
      await community.addCommunityUser(user);
      for (const type of [
        "remove-many-community-users",
        "remove-many-domain-users",
      ] as const) {
        await run({
          type,
          communityId: community.id,
          domainId: domain.id,
          userIds: [user.id],
        });
        for (const row of [folder, root, community, domain]) {
          assert.equal((await row.reload()).counter_posts, 1);
          assert.equal(row.counter_points, 1);
        }
        assert.equal(folder.counter_users, 2);
        assert.equal(root.counter_users, 2);
      }
      await run({
        type: "remove-many-group-users-and-delete-content",
        groupId: group.id,
        userIds: [author.id],
      });
      for (const row of [group, folder, root, community, domain]) {
        assert.equal((await row.reload()).counter_posts, 0);
        assert.equal(row.counter_points, 0);
      }
      assert.equal(folder.counter_users, 1);
      assert.equal(root.counter_users, 1);
      await root.update({ in_group_folder_id: folder.id });
      await assert.rejects(
        run({
          type: "remove-many-group-users",
          groupId: group.id,
          userIds: [user.id],
        }),
        /Cycle in group folder hierarchy/,
      );
      assert.equal(await group.hasGroupUser(user), true);
      assert.equal((await group.reload()).counter_users, 1);
      await root.update({ in_group_folder_id: null });
    },
  );
  for (const level of ["community", "domain"] as const) {
    await ctx.test(
      level + " removal picks up children transferred into an empty collection",
      async () => {
        const slug = "empty-" + level;
        const source = await deletionFixture(fixture, "source-" + slug);
        const base = { ...source.client, name: slug, access: 0 };
        const empty =
          level === "domain"
            ? await db.Domain.create({
                ...base,
                domain_name: slug + ".invalid",
                default_locale: "en",
              })
            : await db.Community.create({
                ...base,
                hostname: slug,
                domain_id: source.domain.id,
                user_id: user.id,
              });
        await source.community.addCommunityUser(source.author);
        await source.group.addGroupUser(source.author);
        await overlap(
          db,
          (transaction) => {
            const options = {
              transaction,
              lock: transaction.LOCK.NO_KEY_UPDATE,
            };
            return level === "domain"
              ? db.Domain.findByPk(empty.id, options)
              : db.Community.findByPk(empty.id, options);
          },
          () =>
            source.run({
              type: `remove-many-${level}-users-and-delete-content`,
              ...(level === "domain"
                ? { domainId: empty.id }
                : { communityId: empty.id }),
              userIds: [source.author.id],
              skipRecount: true,
            }),
          (transaction) =>
            level === "domain"
              ? source.community.update(
                  { domain_id: empty.id },
                  { transaction },
                )
              : source.group.update(
                  { community_id: empty.id },
                  { transaction },
                ),
        );
        assert.equal(await source.group.hasGroupUser(source.author), false);
        assert.equal(
          await source.community.hasCommunityUser(source.author),
          level === "community",
        );
        assert.equal(await db.Post.findByPk(source.post.id), null);
        assert.equal(await db.Endorsement.findByPk(source.vote.id), null);
        assert.equal(await db.PointQuality.findByPk(source.quality.id), null);
      },
    );
    await ctx.test(
      level +
        " removal reselects child memberships and contributions after an ownership swap",
      async () => {
        const a = await deletionFixture(fixture, "removal-from-" + level);
        const b = await deletionFixture(fixture, "removal-to-" + level);
        const users = [a.author, b.author];
        for (const { domain, community, group } of [a, b]) {
          await domain.addDomainUsers(users);
          await community.addCommunityUsers(users);
          await group.addGroupUsers(users);
        }
        await overlap(
          db,
          (transaction) =>
            db.Point.findByPk(a.point.id, {
              transaction,
              lock: transaction.LOCK.UPDATE,
            }),
          () =>
            a.run({
              type: `remove-many-${level}-users-and-delete-content`,
              domainId: a.domain.id,
              communityId: a.community.id,
              userIds: users.map((u) => u.id),
              skipRecount: level === "community",
            }),
          async (transaction) => {
            // Membership counts stay identical and the locked point keeps
            // its group ID. The hierarchy alone changes.
            if (level === "community") {
              await a.group.update(
                { community_id: b.community.id },
                { transaction },
              );
              await b.group.update(
                { community_id: a.community.id },
                { transaction },
              );
            } else {
              await a.community.update(
                { domain_id: b.domain.id },
                { transaction },
              );
              await b.community.update(
                { domain_id: a.domain.id },
                { transaction },
              );
            }
          },
        );
        for (const row of [a.post, a.vote, a.point, a.quality, a.activity])
          assert.equal((await row.reload()).deleted, false);
        assert.equal((await a.post.reload()).counter_endorsements_up, 1);
        assert.equal((await a.point.reload()).counter_quality_down, 1);
        assert.equal(await db.Post.findByPk(b.post.id), null);
        assert.equal(await db.Endorsement.findByPk(b.vote.id), null);
        assert.equal(await db.PointQuality.findByPk(b.quality.id), null);
        for (const member of users) {
          assert.equal(await a.group.hasGroupUser(member), true);
          assert.equal(await b.group.hasGroupUser(member), false);
          assert.equal(
            await a.community.hasCommunityUser(member),
            level === "domain",
          );
          assert.equal(
            await b.community.hasCommunityUser(member),
            level === "community",
          );
          assert.equal(
            await a.domain.hasDomainUser(member),
            level === "community",
          );
          assert.equal(await b.domain.hasDomainUser(member), true);
        }
      },
    );
  }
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
    "deleting one voter's contributions keeps the direction of surviving votes",
    async () => {
      const { client, group, post, point, vote, quality, run } =
        await deletionFixture(fixture, "signed-votes");
      await vote.update({ value: 2 });
      await quality.update({ value: -3 });
      const second = await db.User.create({
        name: "Second voter",
        status: "active",
      });
      const fields = { ...client, user_id: second.id, status: "active" };
      await db.Endorsement.create({ ...fields, post_id: post.id, value: -2 });
      await db.PointQuality.create({ ...fields, point_id: point.id, value: 3 });
      await post.update({ counter_endorsements_down: 1 });
      await point.update({ counter_quality_up: 1 });
      await run({
        type: "delete-group-user-content",
        groupId: group.id,
        userId: second.id,
        skipRecount: true,
      });
      await post.reload();
      await point.reload();
      assert.deepEqual(
        [post.counter_endorsements_up, post.counter_endorsements_down],
        [1, 0],
      );
      assert.deepEqual(
        [point.counter_quality_up, point.counter_quality_down],
        [0, 1],
      );
      assert.equal((await vote.reload()).value, 2);
      assert.equal((await quality.reload()).value, -3);
    },
  );
  for (const kind of ["endorsements", "qualities"] as const) {
    await ctx.test(
      "overlapping removals recount " + kind + " after the first commit",
      async () => {
        const { ContributionDeletion } =
          await import("../../src/services/engine/content/deleteContributions.js");
        const { client, group, post, point, quality, author, run } =
          await deletionFixture(fixture, "concurrent-" + kind);
        const second = await db.User.create({
          name: "Second voter",
          status: "active",
        });
        const vote = { ...client, user_id: second.id, status: "active" };
        if (kind === "endorsements") {
          await db.Endorsement.create({ ...vote, post_id: post.id, value: 1 });
          await post.update({ counter_endorsements_up: 2 });
        } else {
          // Both accounts must own only votes, not the point or its parent.
          await quality.update({ user_id: user.id });
          await point.update({ user_id: author.id, counter_quality_down: 2 });
          await db.PointQuality.create({
            ...vote,
            point_id: point.id,
            value: -1,
          });
        }
        await overlap(
          db,
          async (transaction) => {
            if (kind === "endorsements")
              await new ContributionDeletion(transaction, [
                author.id,
              ]).endorsements();
            else
              await new ContributionDeletion(transaction, [user.id]).inGroups([
                group.id,
              ]);
          },
          () =>
            kind === "endorsements"
              ? run({ type: "delete-user-endorsements", userId: second.id })
              : run({
                  type: "delete-group-user-content",
                  groupId: group.id,
                  userId: second.id,
                  skipRecount: true,
                }),
        );
        if (kind === "endorsements") {
          assert.equal(await post.countEndorsements(), 0);
          assert.equal((await post.reload()).counter_endorsements_up, 0);
        } else {
          assert.equal(await point.countPointQualities(), 0);
          assert.equal((await point.reload()).counter_quality_down, 0);
        }
      },
    );
  }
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
