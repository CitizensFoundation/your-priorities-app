import assert from "node:assert/strict";
import type { WorkerFixture } from "./index.js";
import { deletionFixture } from "./deletion.js";
import { overlap } from "./overlap.js";

export async function checkConcurrentRemoval(fixture: WorkerFixture) {
  const { db, ctx, user } = fixture;
  const { removeMembers } =
    await import("../../src/services/engine/content/removeMembers.js");
  const { recountMemberships } =
    await import("../../src/services/engine/content/membershipCounters.js");
  const { movePost, PostMoves } =
    await import("../../src/services/engine/posts/movePost.js");
  await ctx.test(
    "removal rechecks contribution IDs when two discussions trade groups",
    async () => {
      const local = await deletionFixture(fixture, "remove-swap-local");
      const incoming = await deletionFixture(fixture, "remove-swap-incoming");
      const members = [local.author, incoming.author];
      await local.group.addGroupUsers(members);
      for (const { point, author } of [local, incoming])
        await point.update({ user_id: author.id });
      await overlap(
        db,
        async (transaction) => {
          const moves = new PostMoves(transaction);
          for (const [from, to] of [
            [local, incoming],
            [incoming, local],
          ])
            await moves.move(from.post, {
              group_id: to.group.id,
              community_id: to.community.id,
              domain_id: to.domain.id,
            });
          await moves.finish();
        },
        () =>
          local.run({
            type: "remove-many-group-users-and-delete-content",
            groupId: local.group.id,
            userIds: members.map((member) => member.id),
          }),
      );
      for (const member of members)
        assert.equal(await local.group.hasGroupUser(member), false);
      for (const [discussion, removed] of [
        [local, false],
        [incoming, true],
      ] as const) {
        const { post, point, vote, quality, activity } = discussion;
        const rows = [
          await db.Post.findByPk(post.id),
          await db.Point.findByPk(point.id),
          await db.Endorsement.findByPk(vote.id),
          await db.PointQuality.findByPk(quality.id),
          await db.AcActivity.findByPk(activity.id),
        ];
        for (const row of rows) assert.equal(row === null, removed);
      }
      assert.equal((await local.group.reload()).counter_posts, 0);
      assert.equal((await incoming.group.reload()).counter_posts, 1);
    },
  );

  for (const kind of ["post", "reply", "endorsement", "quality"] as const) {
    await ctx.test(
      "member removal includes an incoming " +
        kind +
        " even with recount disabled",
      async () => {
        const local = await deletionFixture(fixture, "removal-local-" + kind);
        const incoming = await deletionFixture(
          fixture,
          "removal-incoming-" + kind,
        );
        const { author, group, run } = local;
        const { post, point, vote, quality, activity } = incoming;
        const owner = { user_id: author.id };
        if (kind === "post") await post.update(owner);
        if (kind === "reply") await point.update(owner);
        if (kind === "endorsement") await vote.update(owner);
        if (kind === "quality") await quality.update(owner);
        await activity.update(owner);
        await group.addGroupUser(author.id);
        await overlap(
          db,
          (transaction) =>
            db.Point.findByPk(local.point.id, {
              transaction,
              lock: transaction.LOCK.UPDATE,
            }),
          () =>
            run({
              type: "remove-many-group-users-and-delete-content",
              groupId: group.id,
              userIds: [author.id],
              skipRecount: true,
            }),
          (transaction) =>
            movePost(
              post,
              {
                group_id: group.id,
                community_id: local.community.id,
                domain_id: local.domain.id,
              },
              transaction,
            ),
        );
        assert.equal(await group.hasGroupUser(author), false);
        assert.equal(await db.AcActivity.findByPk(activity.id), null);
        assert.equal(!!(await db.Post.findByPk(post.id)), kind !== "post");
        assert.equal(!!(await db.Point.findByPk(point.id)), kind !== "reply");
        assert.equal(
          !!(await db.Endorsement.findByPk(vote.id)),
          kind !== "endorsement",
        );
        assert.equal(
          !!(await db.PointQuality.findByPk(quality.id)),
          kind !== "quality",
        );
        if (kind === "reply")
          assert.equal((await post.reload()).counter_points, 0);
        if (kind === "endorsement")
          assert.equal((await post.reload()).counter_endorsements_up, 0);
        if (kind === "quality")
          assert.equal((await point.reload()).counter_quality_down, 0);
      },
    );
  }
  await ctx.test(
    "repeated vote replacement rolls back member removal even when the parent and count stay fixed",
    async () => {
      const { client, group, post, author, vote, activity, run } =
        await deletionFixture(fixture, "unstable-member-vote");
      await group.addGroupUser(author.id);
      const hook = "replaceMemberVote";
      let attempts = 0;
      db.Group.addHook("afterFind", hook, async (_, options) => {
        if (!options.lock) return;
        const { transaction } = options;
        assert.ok(transaction);
        attempts++;
        await db.Endorsement.update(
          { deleted: true },
          { where: { id: vote.id }, transaction },
        );
        await db.Endorsement.create(
          {
            ...client,
            post_id: post.id,
            user_id: author.id,
            value: 1,
            status: "active",
          },
          { transaction },
        );
      });
      try {
        await assert.rejects(
          run({
            type: "remove-many-group-users-and-delete-content",
            groupId: group.id,
            userIds: [author.id],
            skipRecount: true,
          }),
          /Content kept changing/,
        );
      } finally {
        db.Group.removeHook("afterFind", hook);
      }
      assert.equal(attempts, 3);
      assert.ok(await group.hasGroupUser(author));
      assert.ok(await db.Post.findByPk(post.id));
      assert.ok(await db.Endorsement.findByPk(vote.id));
      assert.ok(await db.AcActivity.findByPk(activity.id));
    },
  );

  for (const onlyQuality of [false, true]) {
    await ctx.test(
      "member removal rechecks the group after waiting on a moved " +
        (onlyQuality ? "point" : "post"),
      async () => {
        const {
          domain,
          community,
          group,
          author,
          post,
          point,
          vote,
          quality,
          run,
        } = await deletionFixture(
          fixture,
          onlyQuality ? "moved-quality" : "moved-votes",
        );
        if (onlyQuality) {
          await post.update({ user_id: user.id });
          await vote.update({ user_id: user.id });
        }
        // Keep another vote of each kind in scope in the same selection.
        const local = await deletionFixture(
          fixture,
          onlyQuality ? "local-quality" : "local-votes",
        );
        await local.post.update({ group_id: group.id });
        await local.point.update({ group_id: group.id });
        await local.vote.update({ user_id: author.id });
        await local.quality.update({ user_id: author.id });
        const destination = await db.Group.create({
          name: "Destination",
          community_id: community.id,
          access: 0,
        });
        await overlap(
          db,
          (transaction) =>
            movePost(
              post,
              {
                group_id: destination.id,
                community_id: community.id,
                domain_id: domain.id,
              },
              transaction,
            ),
          () =>
            run({
              type: "delete-group-user-content",
              groupId: group.id,
              userId: author.id,
            }),
        );
        assert.ok(await db.Endorsement.findByPk(vote.id));
        assert.ok(await db.PointQuality.findByPk(quality.id));
        assert.equal(await db.Endorsement.findByPk(local.vote.id), null);
        assert.equal(await db.PointQuality.findByPk(local.quality.id), null);
        assert.equal((await local.post.reload()).counter_endorsements_up, 0);
        assert.equal((await local.point.reload()).counter_quality_down, 0);
        assert.equal((await post.reload()).group_id, destination.id);
        assert.equal((await point.reload()).group_id, destination.id);
        assert.equal(post.counter_endorsements_up, 1);
        assert.equal(point.counter_quality_down, 1);
      },
    );
  }
  for (const parent of ["group", "folder", "community", "domain"]) {
    await ctx.test(
      "concurrent removals recount their shared " +
        parent +
        " after the first commit",
      async () => {
        const a = await deletionFixture(fixture, "left-" + parent);
        const b = await deletionFixture(fixture, "right-" + parent);
        const right = parent === "group" ? a.group : b.group;
        let shared;
        if (parent === "domain") {
          await b.community.update({ domain_id: a.domain.id });
          shared = a.domain;
        } else if (parent === "group") {
          await b.post.update({ group_id: a.group.id });
          await b.point.update({ group_id: a.group.id });
          shared = a.group;
        } else {
          await right.update({ community_id: a.community.id });
          shared = a.community;
          if (parent === "folder") {
            const folder = {
              community_id: a.community.id,
              access: 0,
              is_group_folder: true,
            };
            const root = await db.Group.create({ ...folder, name: "Root" });
            for (const group of [a.group, right]) {
              const child = await db.Group.create({
                ...folder,
                name: group.name,
                in_group_folder_id: root.id,
              });
              await group.update({ in_group_folder_id: child.id });
            }
            shared = root;
          }
        }
        await a.group.addGroupUsers([user, a.author]);
        await right.addGroupUsers([user, b.author]);
        // Each transaction removes a separate author's post. The common parent
        // starts with one post per branch and only the shared reader remains.
        await db.sequelize.transaction((transaction) =>
          recountMemberships([a.group.id, right.id], [], [], transaction),
        );
        await shared.reload();
        assert.equal(shared.counter_posts, 2);
        assert.equal(shared.counter_points, 2);
        const type = "remove-many-group-users-and-delete-content";
        await overlap(
          db,
          (transaction) =>
            removeMembers(
              { type, groupId: a.group.id, userIds: [a.author.id] },
              transaction,
            ),
          () => b.run({ type, groupId: right.id, userIds: [b.author.id] }),
        );
        await shared.reload();
        assert.equal(shared.counter_posts, 0);
        assert.equal(shared.counter_points, 0);
        if (parent === "group" || parent === "folder")
          assert.equal(shared.counter_users, 1);
      },
    );
  }
}
