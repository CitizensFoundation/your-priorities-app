import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
import { deletionFixture } from "../workers/deletion.js";
import { overlap } from "../workers/overlap.js";
import { checkContributionAccess } from "./contributionAccess.js";
import { checkSessionEndorsements } from "./sessionEndorsements.js";

export async function checkPendingSubmissions(fixture: HttpFixture) {
  const { ctx, db, user, origin, request, redisClient, jobs } = fixture;
  function send(
    path: string,
    body: object,
    groupId?: number,
    method = "POST",
    owner = String(user.id),
    signedIn = true,
  ) {
    const form = body instanceof URLSearchParams;
    return fetch(origin + "/pending" + path, {
      method,
      headers: {
        "x-test-session": signedIn ? "owner" : "guest",
        "X-YP-Pending-Owner": owner,
        ...(groupId && { "X-YP-Pending-Group": String(groupId) }),
        ...(!form && { "Content-Type": "application/json" }),
      },
      body: form ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
  }
  const conflict = async (res: Response, code: string) => {
    assert.equal(res.status, 409, code);
    assert.equal(((await res.json()) as { code: string }).code, code);
  };
  async function sessionVote(post_id: number) {
    const session = await request("/users/loggedInUser/isloggedin");
    assert.equal(session.status, 200);
    const { Endorsements } = (await session.json()) as {
      Endorsements: {
        post_id: number;
        value: number;
        Post: { group_id: number };
      }[];
    };
    return Endorsements.find((vote) => vote.post_id === post_id);
  }
  async function confirmVote(res: Response, value: number, previous?: number) {
    assert.equal(res.status, 200);
    const { endorsement, oldEndorsementValue } = (await res.json()) as {
      endorsement: { value: number };
      oldEndorsementValue?: number;
    };
    assert.equal(endorsement.value, value);
    assert.equal(oldEndorsementValue, previous);
  }
  function voteActivities(start: number, direction: number) {
    const type =
      direction > 0
        ? "activity.post.endorsement.new"
        : "activity.post.opposition.new";
    return jobs.slice(start).filter((job) => {
      const data = job.data as { workData?: { type: string } };
      return data.workData?.type === type;
    });
  }

  await checkContributionAccess(fixture, send);
  await checkSessionEndorsements(fixture);
  await ctx.test(
    "non-unit endorsements have the same direction in sessions, confirmations and reviewed withdrawals",
    async () => {
      const { group, post } = await deletionFixture(fixture, "non-unit");
      await group.addGroupUser(user);
      await group.update({ configuration: { canVote: true } });
      const path = "/posts/" + post.id + "/endorse";
      for (const value of [2, -3]) {
        const direction = Math.sign(value);
        const start = jobs.length;
        await confirmVote(await request(path, "POST", { value }), direction);
        assert.equal((await sessionVote(post.id))?.value, direction);
        const body = { post_id: post.id, value: direction };
        await confirmVote(
          await send(path, body, group.id),
          direction,
          direction,
        );
        const stored = await db.Endorsement.findOne({
          where: { user_id: user.id, post_id: post.id },
        });
        assert.equal(stored?.value, value);
        assert.equal(voteActivities(start, direction).length, 1);
        await conflict(
          await send(path, { ...body, value: -direction }, group.id, "DELETE"),
          "PENDING_VOTE_CHANGED",
        );
        const removed = await send(path, body, group.id, "DELETE");
        await confirmVote(removed, 0, direction);
        assert.equal((await sessionVote(post.id))?.value, 0);
        await post.reload();
        assert.deepEqual(
          [post.counter_endorsements_up, post.counter_endorsements_down],
          [1, 0],
        );
      }
    },
  );
  await ctx.test(
    "pending votes update cached rankings exactly once and refuse stale removals",
    async () => {
      const { group, post } = await deletionFixture(fixture, "replay-votes");
      await group.update({ configuration: { canVote: true } });
      await group.addGroupUser(user);
      const path = "/posts/" + post.id + "/endorse";
      const vote = (value: number, method = "POST") =>
        send(path, { post_id: post.id, value }, group.id, method);
      const key = "cache:posts:{" + group.id + "}";
      const page = async (up: number, down: number) => {
        const res = await request(
          "/groups/" + group.id + "/posts/top/null/open",
        );
        assert.equal(res.status, 200);
        const { posts } = (await res.json()) as {
          posts: {
            id: number;
            counter_endorsements_up: number;
            counter_endorsements_down: number;
          }[];
        };
        assert.deepEqual(
          posts.map((p) => [
            p.id,
            p.counter_endorsements_up,
            p.counter_endorsements_down,
          ]),
          [[post.id, up, down]],
        );
        assert.ok(await redisClient.get(key));
      };
      await page(1, 0);
      const start = jobs.length;
      const results = await Promise.all([
        vote(1),
        request(path, "POST", { value: 1 }),
      ]);
      assert.deepEqual(
        results.map((r) => r.status),
        [200, 200],
      );
      assert.equal(await redisClient.get(key), null);
      assert.equal(voteActivities(start, 1).length, 1);
      await page(2, 0);
      assert.equal((await vote(-1)).status, 200);
      await page(1, 1);
      await conflict(await vote(1, "DELETE"), "PENDING_VOTE_CHANGED");
      assert.equal((await post.reload()).counter_endorsements_down, 1);
      assert.equal((await vote(-1, "DELETE")).status, 200);
      await page(1, 0);
      await group.update({ configuration: { canVote: false } });
      await conflict(await vote(1), "GROUP_VOTING_CLOSED");
      assert.equal((await request(path, "POST", { value: 1 })).status, 401);
    },
  );
  await ctx.test(
    "a cache outage cannot turn a committed vote into a failed or duplicate submission",
    async (t) => {
      const { group, post } = await deletionFixture(
        fixture,
        "replay-cache-failure",
      );
      await group.update({ configuration: { canVote: true } });
      await group.addGroupUser(user);
      const key = "cache:posts:{" + group.id + "}";
      await redisClient.setEx(key, 60, "stale");
      const invalidate = t.mock.method(redisClient, "del", async () => {
        throw new Error("cache unavailable");
      });
      const vote = () =>
        send(
          "/posts/" + post.id + "/endorse",
          { post_id: post.id, value: 1 },
          group.id,
        );
      assert.equal((await vote()).status, 200);
      assert.equal((await post.reload()).counter_endorsements_up, 2);
      assert.equal(invalidate.mock.callCount(), 1);
      invalidate.mock.restore();
      assert.equal((await vote()).status, 200);
      assert.equal(await redisClient.get(key), null);
      assert.equal((await post.reload()).counter_endorsements_up, 2);
      assert.equal(
        await db.Endorsement.count({
          where: { post_id: post.id, user_id: user.id },
        }),
        1,
      );
    },
  );
  await ctx.test(
    "form submissions keep private author votes in the session and enforce one quota across clients",
    async () => {
      const { group, post, author } = await deletionFixture(
        fixture,
        "replay-ideas",
      );
      await group.addGroupUser(user);
      const configuration = {
        canVote: true,
        canAddNewPosts: true,
        maxNumberOfGroupVotes: 1,
        allPostsBlockedByDefault: true,
      };
      await group.update({
        configuration,
        counter_posts: 1,
        counter_points: 1,
      });
      const path = "/posts/" + group.id;
      const idea = () =>
        new URLSearchParams({
          name: "Waiting for review",
          description: "Form",
          pointFor: "Initial argument",
        });
      const previous = await request(
        "/groups/" + group.id + "/posts/newest/null/open",
      );
      assert.equal(previous.status, 200);
      const wrongOwner = await send(
        path,
        idea(),
        undefined,
        "POST",
        String(author.id),
      );
      assert.equal(wrongOwner.status, 412);
      const saved = await send(path, idea());
      assert.equal(saved.status, 200);
      const { id } = (await saved.json()) as { id: number };
      assert.equal(
        await redisClient.get("cache:posts:{" + group.id + "}"),
        null,
      );
      const stored = await db.Post.unscoped().findByPk(id, {
        rejectOnEmpty: true,
      });
      assert.equal(stored.status, "blocked");
      assert.equal(stored.data?.submittedBlocked, true);
      assert.equal(stored.counter_endorsements_up, 1);
      // Collection totals include pending submissions, while public debate
      // counts only include published arguments.
      await group.reload();
      assert.deepEqual([group.counter_posts, group.counter_points], [2, 2]);
      assert.equal(await db.Point.count({ where: { post_id: id } }), 0);
      assert.equal(await db.PostRevision.count({ where: { post_id: id } }), 1);
      const initial = await db.Point.unscoped().findOne({
        where: { post_id: id, status: "blocked" },
        rejectOnEmpty: true,
      });
      assert.equal(initial.content, "Initial argument");
      assert.equal(
        await db.PointRevision.count({
          where: { point_id: initial.id, status: "blocked" },
        }),
        1,
      );
      assert.equal((await sessionVote(id))?.Post.group_id, group.id);
      await conflict(
        await request("/posts/" + post.id + "/endorse", "POST", { value: 1 }),
        "GROUP_VOTE_LIMIT",
      );
      await conflict(await send(path, idea()), "GROUP_VOTE_LIMIT");
      await group.update({
        configuration: { ...configuration, canAddNewPosts: false },
      });
      await conflict(await send(path, idea()), "GROUP_POSTS_CLOSED");
      assert.equal(
        await db.Post.unscoped().count({
          where: { group_id: group.id, user_id: user.id },
        }),
        1,
      );
      const { moderate } =
        await import("../../src/services/engine/moderation/process_moderation_items.js");
      await moderate(
        { key: "groupId", id: group.id },
        "block",
        [{ modelType: "post", id }],
        false,
      );
      assert.equal(await sessionVote(id), undefined);
      assert.equal(
        (await request("/posts/" + post.id + "/endorse", "POST", { value: 1 }))
          .status,
        200,
      );
      assert.equal(
        (await request("/posts/" + post.id + "/endorse", "DELETE")).status,
        200,
      );
      await group.update({ configuration });
      assert.equal((await send(path, idea())).status, 200);
    },
  );
  await ctx.test(
    "a new idea and a vote on another post cannot spend the last group vote twice",
    async () => {
      const { group, post } = await deletionFixture(
        fixture,
        "replay-allowance",
      );
      await group.addGroupUser(user);
      await group.update({
        configuration: {
          canAddNewPosts: true,
          canVote: true,
          maxNumberOfGroupVotes: "1",
        },
      });
      const results = await Promise.all([
        send("/posts/" + group.id, { name: "Competing idea" }),
        send(
          "/posts/" + post.id + "/endorse",
          { post_id: post.id, value: 1 },
          group.id,
        ),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
      for (const res of results)
        if (res.status === 409) await conflict(res, "GROUP_VOTE_LIMIT");
      assert.equal(
        await db.Endorsement.count({
          where: { user_id: user.id, value: 1 },
          include: [
            { model: db.Post, required: true, where: { group_id: group.id } },
          ],
        }),
        1,
      );
    },
  );
  await ctx.test(
    "reviewed arguments lock debate settings, honor administrators and bypass stale page counts",
    async () => {
      const { group, post } = await deletionFixture(
        fixture,
        "replay-arguments",
      );
      await group.addGroupUser(user);
      const point = () =>
        send(
          "/points/" + group.id,
          {
            postId: post.id,
            value: 1,
            content: "New argument",
            isAdmin: true,
            user_id: group.user_id,
          },
          group.id,
        );
      await overlap(
        db,
        (transaction) =>
          group.update(
            {
              configuration: { disableDebate: true, allowAdminsToDebate: true },
            },
            { transaction },
          ),
        async () => conflict(await point(), "GROUP_DEBATE_CLOSED"),
      );
      await group.addGroupAdmin(user);
      const list = "/groups/" + group.id + "/posts/top/null/open";
      assert.equal((await request(list)).status, 200);
      const added = await point();
      assert.equal(added.status, 200);
      const { id } = (await added.json()) as { id: number };
      assert.equal(
        await db.PointRevision.count({ where: { point_id: id } }),
        1,
      );
      assert.equal((await post.reload()).counter_points, 2);
      assert.equal(
        await redisClient.get("cache:posts:{" + group.id + "}"),
        null,
      );
      const { posts } = (await (await request(list)).json()) as {
        posts: { counter_points: number }[];
      };
      assert.equal(posts[0].counter_points, 2);
      await redisClient.setEx(
        "cache:post_points:" + post.id + ":offsetup:33:",
        60,
        JSON.stringify({ count: 0, points: [] }),
      );
      const count = await request(
        "/posts/" + post.id + "/points?countOnly=true&offsetUp=33",
      );
      assert.deepEqual(await count.json(), { count: 2 });
    },
  );
  for (const kind of ["point", "vote", "ordinary vote"] as const) {
    await ctx.test(
      "a move cannot redirect a waiting submission (" + kind + ")",
      async () => {
        const { group, post } = await deletionFixture(
          fixture,
          "move-during-" + kind.replace(" ", "-"),
        );
        const settings = { canVote: true };
        await group.update({ configuration: settings });
        const target = await db.Group.create({
          name: "New group",
          community_id: group.community_id,
          access: 0,
          configuration: settings,
        });
        const path = "/posts/" + post.id + "/endorse";
        await overlap(
          db,
          (transaction) =>
            post.update({ group_id: target.id }, { transaction }),
          async () => {
            if (kind === "ordinary vote") {
              assert.equal(
                (await request(path, "POST", { value: 1 })).status,
                404,
              );
              return;
            }
            const res =
              kind === "point"
                ? await send(
                    "/points/" + group.id,
                    { postId: post.id, value: 1, content: "Stale" },
                    group.id,
                  )
                : await send(path, { post_id: post.id, value: 1 }, group.id);
            await conflict(res, "PENDING_GROUP_CHANGED");
          },
        );
        await target.update({ access: db.Group.ACCESS_SECRET });
        assert.equal(
          (await send(path, { post_id: post.id, value: 1 }, group.id)).status,
          404,
        );
        assert.equal(
          await db.Endorsement.count({
            where: { post_id: post.id, user_id: user.id },
          }),
          0,
        );
        assert.equal(
          await db.Point.count({
            where: { post_id: post.id, content: "Stale" },
          }),
          0,
        );
      },
    );
  }
  await ctx.test(
    "the pending survey path accepts anonymous responses only when signed out",
    async () => {
      const { group } = await deletionFixture(fixture, "replay-survey");
      const path = "/groups/" + group.id + "/survey";
      const survey = { structuredAnswers: [{ uniqueId: "hello", value: "A" }] };
      assert.equal(
        (await send(path, survey, undefined, "POST", "anonymous")).status,
        412,
      );
      assert.equal(
        (await send(path, survey, undefined, "POST", "anonymous", false))
          .status,
        200,
      );
      const responses = await db.Post.unscoped().findAll({
        where: { group_id: group.id, content_type: db.Post.CONTENT_SURVEY },
      });
      assert.equal(responses.length, 1);
      assert.notEqual(responses[0].user_id, user.id);
    },
  );
}
