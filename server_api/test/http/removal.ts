import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
import { deletionFixture } from "../workers/deletion.js";
import { overlap } from "../workers/overlap.js";

export async function checkItemRemoval(fixture: HttpFixture) {
  const { db, ctx, user, request, jobs } = fixture;
  const { movePost, lockMovePoints } =
    await import("../../src/services/engine/posts/movePost.js");
  for (const operation of ["post", "point", "recount"] as const) {
    await ctx.test(
      operation +
        " counters follow a published legacy reply through its post when the group key is missing",
      async () => {
        const { post, point, group, community, domain, client, run } =
          await deletionFixture(fixture, "legacy-group-" + operation);
        await post.update({ user_id: user.id, counter_points: 2 });
        await point.update({ group_id: null });
        const reply = {
          ...client,
          post_id: post.id,
          user_id: user.id,
          value: 1,
          content: "Other reply",
          status: "published",
        };
        await db.Point.bulkCreate([
          { ...reply, group_id: group.id },
          { ...reply, group_id: null, status: "blocked" },
          { ...reply, group_id: null, deleted: true },
          { ...reply, group_id: fixture.group.id },
          {
            ...reply,
            group_id: group.id,
            post_id: null,
            value: 0,
            content_type: db.Point.CONTENT_NEWS_STORY,
          },
        ]);
        const folder = await db.Group.create({
          name: "Legacy folder",
          access: 0,
          is_group_folder: true,
          community_id: community.id,
        });
        const totals = { counter_posts: 1, counter_points: 3 };
        await group.update({ ...totals, in_group_folder_id: folder.id });
        await folder.update(totals);
        await community.update(totals);
        await domain.update(totals);
        const check = async (posts: number, points: number) => {
          for (const row of [group, folder, community, domain]) {
            await row.reload();
            assert.equal(row.counter_posts, posts, row.name);
            assert.equal(row.counter_points, points, row.name);
          }
        };
        if (operation === "recount") {
          const { recountGroup } =
            await import("../../src/scripts/recountGroup.js");
          await recountGroup(db, [String(group.id)]);
          await check(1, 3);
          return;
        }
        if (operation === "point") {
          assert.equal(
            (await request("/points/" + point.id, "DELETE")).status,
            200,
          );
          await check(1, 2);
          assert.equal((await post.reload()).counter_points, 1);
        }
        assert.equal(
          (await request("/posts/" + post.id, "DELETE")).status,
          200,
        );
        await check(0, 1);
        await run({
          type: "delete-post-content",
          postId: post.id,
          includePoints: true,
        });
        assert.equal(await db.Point.findByPk(point.id), null);
        await check(0, 1);
      },
    );
  }
  await ctx.test(
    "a folder retry during deletion refreshes both branches and decrements the discussion only once",
    async () => {
      const { group, post, point, community, domain, client } =
        await deletionFixture(fixture, "deletion-reparent");
      const common = {
        community_id: community.id,
        user_id: user.id,
        access: 0,
      };
      const oldRoot = await db.Group.create({
        ...common,
        name: "Old root",
        is_group_folder: true,
        counter_posts: 2,
        counter_points: 3,
      });
      const newRoot = await db.Group.create({
        ...common,
        name: "New root",
        is_group_folder: true,
      });
      const parent = await db.Group.create({
        ...common,
        name: "Parent",
        is_group_folder: true,
        in_group_folder_id: oldRoot.id,
        counter_posts: 1,
        counter_points: 2,
      });
      await db.Group.create({
        ...common,
        name: "Sibling",
        in_group_folder_id: oldRoot.id,
        counter_posts: 1,
        counter_points: 1,
      });
      await group.update({
        in_group_folder_id: parent.id,
        counter_posts: 1,
        counter_points: 2,
      });
      await db.Point.create({
        ...client,
        group_id: group.id,
        user_id: user.id,
        post_id: post.id,
        value: 1,
        status: "published",
        content: "Remaining reply",
      });
      await post.update({ counter_points: 2 });
      await community.update({ counter_posts: 2, counter_points: 3 });
      await domain.update({ counter_posts: 2, counter_points: 3 });
      const before = jobs.length;
      await overlap(
        db,
        (transaction) =>
          parent.update({ in_group_folder_id: newRoot.id }, { transaction }),
        async () => {
          assert.equal(
            (await request("/points/" + point.id, "DELETE")).status,
            200,
          );
        },
      );
      assert.equal((await post.reload()).counter_points, 1);
      assert.equal(await db.Point.findByPk(point.id), null);
      for (const row of [oldRoot, newRoot, parent, group, community, domain]) {
        const count = row === community || row === domain ? 2 : 1;
        assert.equal((await row.reload()).counter_posts, count, row.name);
        assert.equal(row.counter_points, count, row.name);
      }
      assert.equal(
        jobs.slice(before).filter((job) => job.name === "process-deletion")
          .length,
        1,
      );
    },
  );

  await ctx.test(
    "a point removal waiting on a moved post uses the new group and its parents",
    async () => {
      const source = await deletionFixture(fixture, "delete-moving");
      const target = await deletionFixture(fixture, "delete-moved");
      const { post, point } = source;
      const totals = { counter_points: 1, counter_posts: 1 };
      for (const { group, community, domain } of [source, target]) {
        await group.update(totals);
        await community.update(totals);
        await domain.update(totals);
      }
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(post.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        async () => {
          assert.equal(
            (await request("/points/" + point.id, "DELETE")).status,
            200,
          );
        },
        async (transaction) => {
          await lockMovePoints([post.id], transaction);
          await db.Group.findAll({
            where: { id: [source.group.id, target.group.id] },
            order: [["id", "asc"]],
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          });
          await movePost(
            post,
            {
              group_id: target.group.id,
              community_id: target.community.id,
              domain_id: target.domain.id,
            },
            transaction,
          );
        },
      );
      assert.equal(await db.Point.findByPk(point.id), null);
      assert.equal((await post.reload()).counter_points, 0);
      for (const row of [source.group, source.community, source.domain]) {
        await row.reload();
        assert.equal(row.counter_posts, 0);
        assert.equal(row.counter_points, 0);
      }
      for (const row of [target.group, target.community, target.domain]) {
        await row.reload();
        assert.equal(row.counter_posts, 2);
        assert.equal(row.counter_points, 1);
      }
    },
  );

  await ctx.test(
    "removing a reply before post cleanup does not subtract its counters twice",
    async () => {
      const { post, point, group, community, domain } = await deletionFixture(
        fixture,
        "delete-reply-after-post",
      );
      await post.update({ user_id: user.id });
      const totals = { counter_posts: 2, counter_points: 2 };
      await group.update(totals);
      await community.update(totals);
      await domain.update(totals);
      assert.equal((await request("/posts/" + post.id, "DELETE")).status, 200);
      assert.equal(
        (await request("/points/" + point.id, "DELETE")).status,
        200,
      );
      for (const row of [group, community, domain]) {
        await row.reload();
        assert.equal(row.counter_posts, 1);
        assert.equal(row.counter_points, 1);
      }
    },
  );

  for (const kind of ["post", "point"] as const) {
    await ctx.test(
      kind +
        " deletion commits its counters with the soft delete while a move recounts the group",
      async () => {
        const { client, post, point, group, domain, community } =
          await deletionFixture(fixture, "delete-waits-" + kind);
        await post.update({ user_id: user.id });
        const source = await db.Group.create({
          name: "Incoming",
          user_id: user.id,
          community_id: community.id,
          access: 0,
          counter_posts: 1,
          counter_points: 1,
        });
        const incoming = await db.Post.create({
          ...client,
          user_id: user.id,
          status: "published",
          group_id: source.id,
          name: "Incoming",
          description: "",
          content_type: 0,
          counter_points: 1,
        });
        await db.Point.create({
          ...client,
          user_id: user.id,
          status: "published",
          post_id: incoming.id,
          group_id: source.id,
          value: 1,
          content: "Moving reply",
        });
        await group.update({ counter_posts: 1, counter_points: 1 });
        const totals = { counter_posts: 2, counter_points: 2 };
        await community.update(totals);
        await domain.update(totals);
        const before = jobs.length;
        const remove = () =>
          request(
            kind === "post" ? "/posts/" + post.id : "/points/" + point.id,
            "DELETE",
          );
        await overlap(
          db,
          async (transaction) => {
            await db.Post.findByPk(incoming.id, {
              transaction,
              lock: transaction.LOCK.UPDATE,
            });
            await lockMovePoints([incoming.id], transaction);
            await db.Group.findAll({
              where: { id: [source.id, group.id] },
              order: [["id", "asc"]],
              transaction,
              lock: transaction.LOCK.NO_KEY_UPDATE,
            });
          },
          async () => {
            assert.equal((await remove()).status, 200);
          },
          async (transaction) => {
            await movePost(
              incoming,
              {
                group_id: group.id,
                community_id: community.id,
                domain_id: domain.id,
              },
              transaction,
            );
            assert.ok(await db.Post.findByPk(post.id, { transaction }));
            assert.ok(await db.Point.findByPk(point.id, { transaction }));
            assert.equal(jobs.length, before);
          },
        );
        for (const row of [group, community, domain]) {
          await row.reload();
          assert.equal(row.counter_posts, kind === "post" ? 1 : 2);
          assert.equal(row.counter_points, 1);
        }
        assert.equal((await source.reload()).counter_posts, 0);
        assert.equal(source.counter_points, 0);
        if (kind === "point")
          assert.equal((await post.reload()).counter_points, 0);
        assert.equal(
          jobs.slice(before).filter((job) => job.name === "process-deletion")
            .length,
          1,
        );
      },
    );

    await ctx.test(
      kind +
        " counter failure rolls back removal and a retry schedules cleanup exactly once",
      async () => {
        const { client, post, point, group, domain, community } =
          await deletionFixture(fixture, "rollback-removal-" + kind);
        await post.update({ user_id: user.id, counter_points: 2 });
        await db.Point.create({
          ...client,
          group_id: group.id,
          post_id: post.id,
          user_id: user.id,
          value: -1,
          content: "Another reply",
          status: "published",
        });
        const folder = await db.Group.create({
          name: "Folder",
          user_id: user.id,
          community_id: community.id,
          is_group_folder: true,
          access: 0,
        });
        await group.update({ in_group_folder_id: folder.id });
        const rows = [group, folder, community, domain];
        const totals = { counter_posts: 1, counter_points: 2 };
        await group.update(totals);
        await folder.update(totals);
        await community.update(totals);
        await domain.update(totals);
        const check = async (posts: number, points: number) => {
          for (const row of rows) {
            await row.reload();
            assert.equal(row.counter_posts, posts, row.name);
            assert.equal(row.counter_points, points, row.name);
          }
        };
        const before = jobs.length;
        const remove = () =>
          request(
            kind === "post" ? "/posts/" + post.id : "/points/" + point.id,
            "DELETE",
          );
        const hook = "failFinalCounter";
        db.Domain.addHook("beforeUpdate", hook, () => {
          throw new Error("Injected domain counter failure");
        });
        try {
          assert.equal((await remove()).status, 500);
        } finally {
          db.Domain.removeHook("beforeUpdate", hook);
        }
        assert.equal((await post.reload()).counter_points, 2);
        assert.ok(await db.Point.findByPk(point.id));
        await check(1, 2);
        assert.equal(jobs.length, before);
        assert.equal((await remove()).status, 200);
        if (kind === "post") {
          await check(0, 0);
          assert.equal(await db.Post.findByPk(post.id), null);
        } else {
          await check(1, 1);
          assert.equal((await post.reload()).counter_points, 1);
          assert.equal(await db.Point.findByPk(point.id), null);
        }
        const cleanup = jobs
          .slice(before)
          .filter((job) => job.name === "process-deletion");
        assert.equal(cleanup.length, 1);
        assert.partialDeepStrictEqual(cleanup[0], {
          priority: "critical",
          data: {
            type: "delete-" + kind + "-content",
            userId: user.id,
            ...(kind === "post"
              ? { postId: post.id, includePoints: true }
              : { pointId: point.id }),
          },
        });
      },
    );
  }
}
