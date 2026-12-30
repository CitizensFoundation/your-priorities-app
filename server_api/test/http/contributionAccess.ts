import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
import { deletionFixture } from "../workers/deletion.js";
import { overlap, waitForBlock } from "../workers/overlap.js";

type Replay = (
  path: string,
  body: object,
  groupId?: number,
  method?: string,
) => Promise<Response>;

type Contribution = "idea" | "point" | "vote" | "withdrawal";
function submission(kind: Contribution, groupId: number, postId: number) {
  if (kind === "idea")
    return { path: "/posts/" + groupId, body: { name: "Too late" } };
  if (kind === "point")
    return {
      path: "/points/" + groupId,
      body: { postId, value: 1, content: "Too late" },
    };
  return {
    path: "/posts/" + postId + "/endorse",
    body: { post_id: postId, value: 1 },
  };
}

export async function checkContributionAccess(
  fixture: HttpFixture,
  replay: Replay,
) {
  const { ctx, db, user, request, jobs } = fixture;
  for (const kind of ["idea", "point", "vote", "withdrawal"] as const) {
    await ctx.test(
      "a newly private group rejects a waiting " +
        kind +
        " before writing or enrolling its author",
      async () => {
        const { group, post, author, client } = await deletionFixture(
          fixture,
          "closing-" + kind,
        );
        await group.update({
          user_id: author.id,
          configuration: { canVote: true },
        });
        const { path, body } = submission(kind, group.id, post.id);
        const method = kind === "withdrawal" ? "DELETE" : "POST";
        const where = { user_id: user.id, post_id: post.id };
        if (kind === "withdrawal") {
          await db.Endorsement.create({
            ...client,
            ...where,
            value: 1,
            status: "active",
          });
          await post.update({ counter_endorsements_up: 2 });
        }
        for (const reviewed of [true, false]) {
          await group.update({ access: db.Group.ACCESS_PUBLIC });
          const before = jobs.length;
          await overlap(
            db,
            (transaction) =>
              group.update({ access: db.Group.ACCESS_SECRET }, { transaction }),
            async () => {
              const res = reviewed
                ? await replay(path, body, group.id, method)
                : await request(path, method, body);
              assert.equal(res.status, 404);
            },
          );
          assert.equal(await group.hasGroupUser(user.id), false);
          assert.equal(
            await db.Post.unscoped().count({
              where: { group_id: group.id, user_id: user.id },
            }),
            0,
          );
          assert.equal(
            await db.Point.count({ where: { post_id: post.id } }),
            1,
          );
          assert.equal(
            (await db.Endorsement.findOne({ where }))?.value,
            kind === "withdrawal" ? 1 : undefined,
          );
          assert.equal(jobs.length, before);
        }
        await group.addGroupUser(user);
        assert.equal((await replay(path, body, group.id, method)).status, 200);
      },
    );
  }

  await ctx.test(
    "a community can restrict its login provider while a public submission is waiting",
    async () => {
      const { group, community } = await deletionFixture(
        fixture,
        "login-policy",
      );
      await overlap(
        db,
        (transaction) =>
          community.update(
            { configuration: { forceSecureSamlLogin: true } },
            { transaction },
          ),
        async () =>
          assert.equal(
            (
              await request("/posts/" + group.id, "POST", {
                name: "Restricted",
              })
            ).status,
            404,
          ),
      );
      assert.equal(
        await db.Post.count({
          where: { group_id: group.id, user_id: user.id },
        }),
        0,
      );
      assert.equal(await group.hasGroupUser(user), false);
    },
  );

  await ctx.test(
    "a group open to its community uses the community that owns it when the write starts",
    async () => {
      const { group, post, author } = await deletionFixture(
        fixture,
        "old-owner",
      );
      const { community } = await deletionFixture(fixture, "new-owner");
      await community.update({
        access: db.Community.ACCESS_CLOSED,
        user_id: author.id,
      });
      await group.update({
        access: db.Group.ACCESS_OPEN_TO_COMMUNITY,
        user_id: author.id,
        configuration: { canVote: true },
      });
      const { path, body } = submission("vote", group.id, post.id);
      const vote = () => replay(path, body, group.id);
      await overlap(
        db,
        (transaction) =>
          group.update({ community_id: community.id }, { transaction }),
        async () => assert.equal((await vote()).status, 404),
      );
      assert.equal(await group.hasGroupUser(user), false);
      assert.equal((await post.reload()).counter_endorsements_up, 1);
      await community.addCommunityUser(user);
      assert.equal((await vote()).status, 200);
      assert.equal(await group.hasGroupUser(user), true);
    },
  );

  async function privateVote(slug: string) {
    const { group, post, author } = await deletionFixture(fixture, slug);
    await group.update({
      access: db.Group.ACCESS_SECRET,
      user_id: author.id,
      configuration: { canVote: true },
    });
    await group.addGroupUser(user);
    return { group, post, ...submission("vote", group.id, post.id) };
  }
  await ctx.test(
    "a revoked private membership is checked on the transaction holding the group",
    async () => {
      const { group, post, path, body } = await privateVote("revoke-member");
      await overlap(
        db,
        async (transaction) => {
          await db.Group.findByPk(group.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          });
          await group.removeGroupUser(user, { transaction });
        },
        async () =>
          assert.equal((await replay(path, body, group.id)).status, 404),
      );
      assert.equal(await group.hasGroupUser(user), false);
      assert.equal(
        await db.Endorsement.count({
          where: { post_id: post.id, user_id: user.id },
        }),
        0,
      );
    },
  );

  await ctx.test(
    "a private vote holds its membership grant through the write and cannot rejoin after revocation",
    async () => {
      const { group, post, path, body } = await privateVote("retain-grant");
      let removal: Promise<unknown> | undefined;
      const hook = "revoke-after-access-check";
      db.Endorsement.addHook("beforeCreate", hook, async (_, options) => {
        assert.ok(options.transaction);
        removal = group.removeGroupUser(user.id);
        await waitForBlock(db, options.transaction, removal);
      });
      try {
        const response = await request(path, "POST", body);
        assert.equal(response.status, 200);
        assert.ok(removal);
      } finally {
        db.Endorsement.removeHook("beforeCreate", hook);
        await removal;
      }
      assert.equal(await group.hasGroupUser(user.id), false);
      assert.equal((await post.reload()).counter_endorsements_up, 2);
    },
  );

  await ctx.test(
    "closing a group after the vote commits cannot turn an outsider into a member",
    async (t) => {
      const { group, post, author } = await deletionFixture(
        fixture,
        "no-late-enrollment",
      );
      await group.update({
        user_id: author.id,
        configuration: { canVote: true },
      });
      const join = db.Group.addUserToGroupIfNeeded;
      t.mock.method(
        db.Group,
        "addUserToGroupIfNeeded",
        async (...args: Parameters<typeof join>) => {
          await group.update({ access: db.Group.ACCESS_SECRET });
          return join(...args);
        },
      );
      assert.equal(
        (await request("/posts/" + post.id + "/endorse", "POST", { value: 1 }))
          .status,
        200,
      );
      assert.equal((await post.reload()).counter_endorsements_up, 2);
      assert.equal(await group.hasGroupUser(user), false);
    },
  );

  await ctx.test(
    "membership errors leave committed ideas and arguments confirmed and queued",
    async (t) => {
      const { group, author } = await deletionFixture(
        fixture,
        "membership-failure",
      );
      await group.update({
        user_id: author.id,
        counter_posts: 1,
        counter_points: 1,
      });
      const join = t.mock.method(
        db.Group,
        "addUserToGroupIfNeeded",
        (...args: Parameters<typeof db.Group.addUserToGroupIfNeeded>) => {
          args[2](new Error("Membership storage unavailable"));
        },
      );
      const before = jobs.length;
      const created = await replay("/posts/" + group.id, {
        name: "Already saved",
      });
      assert.equal(created.status, 200);
      const { id } = (await created.json()) as { id: number };
      const point = await replay(
        "/points/" + group.id,
        { postId: id, value: 1, content: "Already saved" },
        group.id,
      );
      assert.equal(point.status, 200);
      const { id: pointId } = (await point.json()) as { id: number };
      assert.equal(join.mock.callCount(), 2);
      assert.equal(
        await db.Post.count({
          where: { group_id: group.id, user_id: user.id },
        }),
        1,
      );
      assert.equal(
        await db.Endorsement.count({
          where: { post_id: id, user_id: user.id },
        }),
        1,
      );
      assert.equal(await db.Point.count({ where: { post_id: id } }), 1);
      assert.equal(
        await db.PointRevision.count({ where: { point_id: pointId } }),
        1,
      );
      await group.reload();
      assert.deepEqual([group.counter_posts, group.counter_points], [2, 2]);
      const types = jobs.slice(before).map((job) => {
        const data = job.data as { type: string; workData?: { type: string } };
        return data.workData?.type ?? data.type;
      });
      for (const type of [
        "activity.post.new",
        "activity.point.new",
        "estimate-post-toxicity",
        "estimate-point-toxicity",
      ])
        assert.ok(types.includes(type), type);
    },
  );
}
