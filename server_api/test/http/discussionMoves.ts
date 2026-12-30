import { checkItemRemoval } from "./removal.js";
import assert from "node:assert/strict";
import { statusEntry } from "../../src/models/bulk_status_update.js";
import type { HttpFixture } from "../backendHttp.js";
import { overlap } from "../workers/overlap.js";
import { deletionFixture } from "../workers/deletion.js";

export async function checkDiscussionMoves(fixture: HttpFixture) {
  const { ctx, db, user, request, domain, community, jobs } = fixture;
  const other = await db.User.create({
    name: "Another contributor",
    status: "active",
  });
  const client = { ip_address: "127.0.0.1", user_agent: "test" };
  const createGroup = (name: string, user_id = user.id) =>
    db.Group.create({ name, user_id, access: 0, community_id: community.id });
  const createPost = (group_id: number) =>
    db.Post.create({
      ...client,
      name: "Discussion",
      description: "Test",
      content_type: 0,
      status: "published",
      group_id,
      user_id: user.id,
    });

  await ctx.test(
    "moving a discussion requires administration of both groups, even for its author",
    async () => {
      const source = await createGroup("Moderated", other.id);
      const destination = await createGroup("Destination", other.id);
      const post = await createPost(source.id);
      const reply = await db.Point.create({
        ...client,
        group_id: source.id,
        user_id: other.id,
        post_id: post.id,
        content: "Not published",
        status: "blocked",
        value: 1,
        content_type: 0,
      });
      const move = () =>
        request("/posts/" + post.id + "/" + destination.id + "/move", "PUT");
      await destination.addGroupAdmin(user.id);
      assert.equal((await move()).status, 403);
      assert.equal((await post.reload()).group_id, source.id);
      await source.addGroupAdmin(user.id);
      await destination.removeGroupAdmin(user.id);
      assert.equal((await move()).status, 403);
      assert.equal((await post.reload()).group_id, source.id);
      assert.equal(
        (await db.Point.unscoped().findByPk(reply.id))?.group_id,
        source.id,
      );
      await destination.addGroupAdmin(user.id);
      assert.equal((await move()).status, 200);
      assert.equal((await post.reload()).group_id, destination.id);
      const moved = await db.Point.unscoped().findByPk(reply.id, {
        rejectOnEmpty: true,
      });
      assert.equal(moved.group_id, destination.id);
      assert.equal(moved.status, "blocked");
    },
  );

  await ctx.test(
    "a move rechecks the source after waiting for a concurrent transfer",
    async () => {
      const source = await createGroup("Original");
      const interim = await createGroup("New owner", other.id);
      const destination = await createGroup("Requested destination");
      const post = await createPost(source.id);
      await overlap(
        db,
        (transaction) => post.update({ group_id: interim.id }, { transaction }),
        async () => {
          const response = await request(
            "/posts/" + post.id + "/" + destination.id + "/move",
            "PUT",
          );
          assert.equal(response.status, 403);
        },
      );
      assert.equal((await post.reload()).group_id, interim.id);
    },
  );

  await ctx.test(
    "an HTTP move reads the destination domain after waiting for the group",
    async () => {
      const source = await deletionFixture(fixture, "http-domain-source");
      const target = await deletionFixture(fixture, "http-domain-target");
      await source.post.update({ user_id: user.id });
      await overlap(
        db,
        (transaction) =>
          db.Group.findByPk(target.group.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          }),
        async () => {
          const response = await request(
            "/posts/" + source.post.id + "/" + target.group.id + "/move",
            "PUT",
          );
          assert.equal(response.status, 200);
        },
        (transaction) =>
          target.community.update({ domain_id: domain.id }, { transaction }),
      );
      for (const row of [source.point, source.activity]) {
        assert.equal((await row.reload()).group_id, target.group.id);
        assert.equal(row.community_id, target.community.id);
        assert.equal(row.domain_id, domain.id);
      }
    },
  );

  await ctx.test(
    "a failed Redis bypass write still returns the committed point once",
    async (t) => {
      const { group, community, domain, post } = await deletionFixture(
        fixture,
        "point-cache-error",
      );
      await group.addGroupUser(user.id);
      const totals = { counter_points: 1 };
      await group.update(totals);
      await community.update(totals);
      await domain.update(totals);
      const cache = t.mock.method(fixture.redisClient, "setEx", async () => {
        throw new Error("Redis unavailable");
      });
      const content = "Committed before cache failure";
      const before = jobs.length;
      const response = await request("/points/" + group.id, "POST", {
        postId: post.id,
        content,
        value: 1,
      });
      assert.equal(cache.mock.callCount(), 1);
      assert.equal(cache.mock.calls[0].arguments[0], "newUserPoint_" + user.id);
      assert.equal(response.status, 200);
      const created = await db.Point.findAll({
        where: { post_id: post.id, content },
      });
      assert.equal(created.length, 1);
      const id = created[0].id;
      assert.partialDeepStrictEqual(await response.json(), { id, content });
      assert.equal(
        await db.PointRevision.count({ where: { point_id: id } }),
        1,
      );
      for (const parent of [post, group, community, domain])
        assert.equal((await parent.reload()).counter_points, 2);
      assert.equal(
        jobs.slice(before).filter((job) => job.name === "process-similarities")
          .length,
        1,
      );
    },
  );
  await ctx.test(
    "debate points accept only for and against, and removal restores every counter",
    async () => {
      const { group, community, domain, post } = await deletionFixture(
        fixture,
        "debate-values",
      );
      await group.addGroupUser(user.id);
      await group.update({ counter_points: 1 });
      await community.update({ counter_points: 1 });
      await domain.update({ counter_points: 1 });
      const check = async (total: number) => {
        for (const parent of [post, group, community, domain])
          assert.equal((await parent.reload()).counter_points, total);
      };
      const content = "Debate value validation";
      const create = (value: unknown) =>
        request("/points/" + group.id, "POST", {
          postId: post.id,
          content,
          value,
        });
      const before = jobs.length;
      for (const value of [0, 2, -2, "0", "2", 1.5, true, [1], null, undefined])
        assert.equal((await create(value)).status, 400, String(value));
      assert.equal(jobs.length, before);
      assert.equal(
        await db.Point.unscoped().count({
          where: { post_id: post.id, content },
        }),
        0,
      );
      await check(1);
      for (const value of [1, -1, "1", "-1"]) {
        assert.equal((await create(value)).status, 200);
        const point = await db.Point.findOne({
          where: { post_id: post.id, content },
          rejectOnEmpty: true,
        });
        assert.equal(point.value, Number(value));
        await check(2);
        assert.equal(
          (await request("/points/" + point.id, "DELETE")).status,
          200,
        );
        await check(1);
      }
    },
  );

  const form = {
    name: "New discussion",
    categoryId: "",
    pointFor: "Initial point",
  };
  for (const kind of ["survey", "pre-moderation"] as const) {
    await ctx.test(
      "a move preserves private " +
        kind +
        " submissions and their initial points",
      async () => {
        const source = await deletionFixture(fixture, "move-" + kind);
        await source.post.update({ user_id: user.id });
        const initial = { counter_posts: 1, counter_points: 1 };
        await source.group.update(initial);
        await source.community.update(initial);
        await source.domain.update(initial);
        const survey = kind === "survey";
        const destination = await db.Group.create({
          name: kind,
          user_id: user.id,
          access: 0,
          community_id: source.community.id,
          configuration: { allPostsBlockedByDefault: !survey },
        });
        await destination.addGroupUser(user.id);
        const submit = survey
          ? await request("/groups/" + destination.id + "/survey", "POST", {
              structuredAnswers: ["Private"],
            })
          : await request("/posts/" + destination.id, "POST", form);
        assert.equal(submit.status, 200);
        const privatePost = await db.Post.unscoped().findOne({
          where: { group_id: destination.id, status: "blocked" },
          rejectOnEmpty: true,
        });
        const hiddenPoints = survey ? 0 : 1;
        const check = async (moved: number) => {
          await source.group.reload();
          assert.equal(source.group.counter_posts, 1 - moved);
          assert.equal(source.group.counter_points, 1 - moved);
          await destination.reload();
          assert.equal(destination.counter_posts, 1 + moved);
          assert.equal(destination.counter_points, hiddenPoints + moved);
          assert.equal(
            await db.Post.count({ where: { group_id: destination.id } }),
            moved,
          );
          assert.equal(
            await db.Point.count({ where: { group_id: destination.id } }),
            moved,
          );
          for (const row of [source.community, source.domain]) {
            await row.reload();
            assert.equal(row.counter_posts, 2);
            assert.equal(row.counter_points, hiddenPoints + 1);
          }
        };
        await check(0);
        await db.Post.create({
          ...source.client,
          name: "Removed submission",
          description: "",
          user_id: user.id,
          group_id: destination.id,
          status: "blocked",
          content_type: privatePost.content_type,
          deleted: true,
        });
        await db.Point.create({
          ...source.client,
          post_id: privatePost.id,
          group_id: destination.id,
          user_id: other.id,
          content: "Moderated reply",
          status: "blocked",
          value: 1,
        });
        const move = async (id: number) => {
          const response = await request(
            "/posts/" + source.post.id + "/" + id + "/move",
            "PUT",
          );
          assert.equal(response.status, 200);
        };
        await move(destination.id);
        await check(1);
        if (!survey)
          await destination.update({
            configuration: { allPostsBlockedByDefault: false },
          });
        await move(source.group.id);
        await check(0);
        assert.equal(await db.Post.findByPk(privatePost.id), null);
      },
    );
  }

  await ctx.test(
    "a survey counter failure rolls back the private response and every increment",
    async (t) => {
      const { group, community, domain } = await deletionFixture(
        fixture,
        "survey-rollback",
      );
      const fail = t.mock.method(db.Domain, "increment", async () => {
        throw new Error("Simulated survey counter failure");
      });
      const response = await request(
        "/groups/" + group.id + "/survey",
        "POST",
        { structuredAnswers: ["A"] },
      );
      assert.equal(response.status, 500);
      assert.equal(fail.mock.callCount(), 1);
      assert.equal(
        await db.Post.unscoped().count({
          where: { group_id: group.id, content_type: db.Post.CONTENT_SURVEY },
        }),
        0,
      );
      for (const row of [group, community, domain])
        assert.equal((await row.reload()).counter_posts, 0);
    },
  );

  await ctx.test("a concurrent move counts a survey exactly once", async () => {
    const { movePost } =
      await import("../../src/services/engine/posts/movePost.js");
    const source = await createGroup("Survey move source");
    const destination = await createGroup("Concurrent survey");
    const otherPost = await createPost(source.id);
    await overlap(
      db,
      async (transaction) => {
        await db.Post.findByPk(otherPost.id, {
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        await db.Group.findAll({
          where: { id: [source.id, destination.id] },
          order: [["id", "asc"]],
          transaction,
          lock: transaction.LOCK.NO_KEY_UPDATE,
        });
      },
      async () => {
        const response = await request(
          "/groups/" + destination.id + "/survey",
          "POST",
          { structuredAnswers: ["Waiting"] },
        );
        assert.equal(response.status, 200);
      },
      async (transaction) => {
        await movePost(
          otherPost,
          {
            group_id: destination.id,
            community_id: community.id,
            domain_id: domain.id,
          },
          transaction,
        );
        assert.equal(
          await db.Post.unscoped().count({
            where: { group_id: destination.id },
            transaction,
          }),
          1,
        );
      },
    );
    assert.equal((await destination.reload()).counter_posts, 2);
  });

  await ctx.test(
    "posts, initial points and later debate points use the owning domain even on another hostname",
    async () => {
      const owner = await deletionFixture(fixture, "creation-domain");
      const { group } = owner;
      await group.addGroupUser(user.id);
      const totals = { counter_posts: 4, counter_points: 6 };
      const parents = [group, owner.community, owner.domain];
      await group.update(totals);
      await owner.community.update(totals);
      await owner.domain.update(totals);
      await domain.reload();
      const original = [domain.counter_posts, domain.counter_points];
      const check = async (posts: number, points: number) => {
        for (const parent of parents) {
          await parent.reload();
          assert.deepEqual(
            [parent.counter_posts, parent.counter_points],
            [posts, points],
            parent.name,
          );
        }
        await domain.reload();
        assert.deepEqual(
          [domain.counter_posts, domain.counter_points],
          original,
        );
      };
      const response = await request("/posts/" + group.id, "POST", form);
      assert.equal(response.status, 200);
      const post = await db.Post.findOne({
        where: { group_id: group.id, name: form.name },
        rejectOnEmpty: true,
      });
      await check(5, 7);
      const content = "Debate on another host";
      assert.equal(
        (
          await request("/points/" + group.id, "POST", {
            postId: post.id,
            content,
            value: 1,
          })
        ).status,
        200,
      );
      const point = await db.Point.findOne({
        where: { post_id: post.id, content },
        rejectOnEmpty: true,
      });
      await check(5, 8);
      assert.equal(
        (await request("/points/" + point.id, "DELETE")).status,
        200,
      );
      await check(5, 7);
      assert.equal((await request("/posts/" + post.id, "DELETE")).status, 200);
      await check(4, 6);
    },
  );
  await ctx.test(
    "a debate point waiting for a group transfer counts against its current parents",
    async () => {
      const source = await deletionFixture(fixture, "creation-transfer-from");
      const target = await deletionFixture(fixture, "creation-transfer-to");
      await source.group.addGroupUser(user.id);
      await overlap(
        db,
        (transaction) =>
          source.group.update(
            { community_id: target.community.id },
            { transaction },
          ),
        async () => {
          const response = await request("/points/" + source.group.id, "POST", {
            postId: source.post.id,
            content: "Waiting for a group move",
            value: 1,
          });
          assert.equal(response.status, 200);
        },
      );
      for (const row of [source.community, source.domain])
        assert.equal((await row.reload()).counter_points, 0);
      for (const row of [source.group, target.community, target.domain])
        assert.equal((await row.reload()).counter_points, 1);
    },
  );
  await ctx.test(
    "post creation and its first point stay invisible to a concurrent move recount until the counters commit",
    async () => {
      const { movePost } =
        await import("../../src/services/engine/posts/movePost.js");
      const source = await createGroup("Other source");
      const destination = await createGroup("Creation and move");
      await destination.addGroupUser(user.id);
      const otherPost = await createPost(source.id);
      const before = jobs.length;
      const target = {
        group_id: destination.id,
        community_id: community.id,
        domain_id: domain.id,
      };
      await overlap(
        db,
        async (transaction) => {
          await db.Post.findByPk(otherPost.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          });
          await db.Group.findAll({
            where: { id: [source.id, destination.id] },
            order: [["id", "asc"]],
            lock: transaction.LOCK.NO_KEY_UPDATE,
            transaction,
          });
        },
        async () => {
          const response = await request(
            "/posts/" + destination.id,
            "POST",
            form,
          );
          assert.equal(response.status, 200);
        },
        async (transaction) => {
          await movePost(otherPost, target, transaction);
          assert.equal(
            await db.Post.count({
              where: { group_id: destination.id },
              transaction,
            }),
            1,
          );
          assert.equal(
            await db.Point.count({
              where: { group_id: destination.id },
              transaction,
            }),
            0,
          );
          assert.equal(jobs.length, before);
        },
      );
      await destination.reload();
      assert.equal(destination.counter_posts, 2);
      assert.equal(destination.counter_points, 1);
      const created = await db.Post.findOne({
        where: { name: form.name, group_id: destination.id },
        rejectOnEmpty: true,
      });
      assert.equal(created.counter_points, 1);
      const where = { post_id: created.id };
      assert.equal(await db.PostRevision.count({ where }), 1);
      assert.equal(await db.Endorsement.count({ where }), 1);
      const point = await db.Point.findOne({ where, rejectOnEmpty: true });
      assert.equal(point.group_id, destination.id);
      assert.equal(
        await db.PointRevision.count({ where: { point_id: point.id } }),
        1,
      );
      assert.ok(
        jobs
          .slice(before)
          .some(
            (job) =>
              job.name === "process-moderation" &&
              (job.data as { pointId?: number }).pointId === point.id,
          ),
      );
    },
  );

  await ctx.test(
    "failing the post counter rolls back its endorsement, revisions, initial point, counters and queue jobs",
    async (t) => {
      const group = await createGroup("Rollback creation");
      const folder = await createGroup("Parent for new post");
      await folder.update({ is_group_folder: true });
      await group.update({ in_group_folder_id: folder.id });
      await group.addGroupUser(user.id);
      const snapshot = async () => ({
        posts: await db.Post.unscoped().count(),
        points: await db.Point.unscoped().count(),
        endorsements: await db.Endorsement.unscoped().count(),
        revisions: await db.PostRevision.count(),
        pointRevisions: await db.PointRevision.count(),
        counters: await Promise.all(
          [group, community, domain].map(async (row) => {
            await row.reload();
            return [row.counter_posts, row.counter_points];
          }),
        ),
        jobs: jobs.length,
      });
      const before = await snapshot();
      const increment = db.Domain.increment.bind(db.Domain);
      const fail = t.mock.method(
        db.Domain,
        "increment",
        async (...args: Parameters<typeof increment>) => {
          if (args[0] === "counter_posts")
            throw new Error("Simulated post counter failure");
          return increment(...args);
        },
      );
      assert.equal(
        (await request("/posts/" + group.id, "POST", form)).status,
        500,
      );
      assert.equal(fail.mock.callCount(), 2);
      assert.deepEqual(await snapshot(), before);
    },
  );

  await ctx.test(
    "point counters hold the post lock through the group update before a bulk move",
    async () => {
      const { processBulkStatusUpdate } =
        await import("../../src/services/workers/bulk_status_update.js");
      const source = await createGroup("Source");
      const destination = await createGroup("Moved discussion");
      await source.addGroupUser(user.id);
      const post = await createPost(source.id);
      const update = await db.BulkStatusUpdate.create({
        name: "Move during reply",
        community_id: community.id,
        user_id: user.id,
        config: {
          groups: [
            {
              id: source.id,
              name: source.name,
              posts: [{ ...statusEntry(post), moveToGroupId: destination.id }],
            },
          ],
        },
      });
      const parentBefore = (await community.reload()).counter_points ?? 0;
      const rootBefore = (await domain.reload()).counter_points ?? 0;
      let move: Promise<void> | undefined;
      await overlap(
        db,
        (transaction) =>
          db.Group.findByPk(source.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          }),
        async () => {
          const result = await request("/points/" + source.id, "POST", {
            postId: post.id,
            content: "Reply",
            value: 1,
          });
          assert.equal(result.status, 200);
        },
        async (transaction) => {
          const unlocked = await db.Post.findAll({
            attributes: ["id"],
            where: { id: post.id },
            lock: transaction.LOCK.UPDATE,
            skipLocked: true,
            transaction,
          });
          assert.equal(unlocked.length, 0);
          move = processBulkStatusUpdate({ bulkStatusUpdateId: update.id });
        },
      );
      await move;
      assert.equal((await post.reload()).group_id, destination.id);
      assert.equal(post.counter_points, 1);
      assert.equal((await source.reload()).counter_points, 0);
      assert.equal((await destination.reload()).counter_points, 1);
      assert.equal((await community.reload()).counter_points, parentBefore + 1);
      assert.equal((await domain.reload()).counter_points, rootBefore + 1);
      assert.equal(
        await db.Point.count({
          where: { post_id: post.id, group_id: destination.id },
        }),
        1,
      );
    },
  );

  await ctx.test(
    "a parent counter failure rolls back point creation and its folder job",
    async (t) => {
      const source = await createGroup("Counter rollback");
      const folder = await createGroup("Parent");
      await folder.update({ is_group_folder: true });
      await source.update({ in_group_folder_id: folder.id });
      await source.addGroupUser(user.id);
      const post = await createPost(source.id);
      const before = jobs.length;
      const revisions = await db.PointRevision.count();
      const parentBefore = (await community.reload()).counter_points;
      const rootBefore = (await domain.reload()).counter_points;
      const fail = t.mock.method(db.Domain, "increment", async () => {
        throw new Error("Simulated domain write failure");
      });
      const result = await request("/points/" + source.id, "POST", {
        postId: post.id,
        content: "Rollback",
        value: 1,
      });
      assert.equal(result.status, 500);
      assert.equal(fail.mock.callCount(), 1);
      assert.equal(await db.Point.count({ where: { post_id: post.id } }), 0);
      assert.equal(await db.PointRevision.count(), revisions);
      assert.equal((await post.reload()).counter_points, 0);
      assert.equal((await source.reload()).counter_points, 0);
      assert.equal((await community.reload()).counter_points, parentBefore);
      assert.equal((await domain.reload()).counter_points, rootBefore);
      assert.equal(jobs.length, before);
    },
  );

  await checkItemRemoval(fixture);
}
