import assert from "node:assert/strict";
import { completed, resultOf } from "../../src/utils/callback.js";
import type { YpRequest } from "../../src/httpTypes.js";
import type { Point } from "../../src/models/instances.js";
import type { WorkerFixture } from "./index.js";
import { deletionFixture } from "./deletion.js";
import { overlap } from "./overlap.js";
import type { AnonymizationJob } from "../../src/services/workers/jobTypes.js";

export async function checkAnonymization(fixture: WorkerFixture) {
  const { ctx, db, user, group, domain, jobs } = fixture;
  const { default: worker } =
    await import("../../src/services/workers/anonymizations.js");
  const { anonymousSystemUser } =
    await import("../../src/services/utils/get_anonymous_system_user.js");
  const anonymous = await anonymousSystemUser();
  const run = (payload: AnonymizationJob) =>
    completed((done) => worker.process(payload, done));
  const client = { ip_address: "192.0.2.15", user_agent: "anonymization" };
  const author = await db.User.create({
    status: "active",
    name: "Contributor",
  });
  const community = await db.Community.create({
    ...client,
    name: "Notice",
    hostname: "notice",
    domain_id: domain.id,
    user_id: user.id,
    access: 1,
  });
  const target = await db.Group.create({
    name: "Subject",
    access: 1,
    user_id: user.id,
    community_id: community.id,
  });
  const authored = {
    ...client,
    status: "published",
    user_id: author.id,
  };
  const common = { ...authored, content_type: 0 };
  const post = await db.Post.create({
    ...common,
    name: "Proposal",
    group_id: target.id,
    description: "Test",
    data: { contact: { email: "private@example.invalid" }, keep: true },
  });
  const outside = await db.Post.create({
    ...common,
    name: "Independent",
    group_id: group.id,
    description: "Elsewhere",
  });
  const point = await db.Point.create({
    ...common,
    post_id: post.id,
    value: 1,
    content: "A comment",
  });
  const revision = await db.PointRevision.create({
    ...authored,
    point_id: point.id,
    value: 1,
    content: "A comment",
  });
  const direct = await db.Point.create({
    ...common,
    community_id: community.id,
    content: "Announcement",
    user_id: user.id,
    value: 0,
  });
  const vote = await db.Endorsement.create({
    ...authored,
    post_id: post.id,
    user_id: user.id,
    value: 1,
  });
  const activity = await db.AcActivity.create({
    type: "activity.point.new",
    status: "active",
    access: 0,
    point_id: point.id,
    group_id: target.id,
    community_id: community.id,
    user_id: author.id,
    actor: { userId: author.id },
  });
  const request = {
    communityId: community.id,
    communityName: community.name,
    userId: user.id,
  };
  await ctx.test(
    "pre-anonymization notices contain only the recipient's contributions",
    async () => {
      const start = jobs.length;
      await run({ type: "notify-community-users", ...request });
      assert.equal(jobs.length, start + 2);
      assert.partialDeepStrictEqual(jobs[start], {
        name: "delayed-job",
        data: {
          workData: {
            userId: author.id,
            object: {
              type: "communityContentToBeAnonymized",
              postIds: [post.id],
              pointIds: [point.id],
            },
          },
        },
      });
      assert.partialDeepStrictEqual(jobs[start + 1], {
        data: {
          workData: { userId: user.id, object: { pointIds: [direct.id] } },
        },
      });
      assert.equal((await post.reload()).user_id, author.id);
    },
  );
  await ctx.test(
    "community anonymization locks posts globally by ID before touching activities",
    async () => {
      const { community, group, post, point, activity } = await deletionFixture(
        fixture,
        "anon-locks",
      );
      const later = await db.Group.create({
        name: "Later group",
        community_id: community.id,
        access: 0,
      });
      // The first post by ID belongs to the last group by ID.
      await post.update({ group_id: later.id });
      await point.update({ group_id: later.id });
      await activity.update({ group_id: later.id });
      const groupOnly = await db.AcActivity.create({
        type: "activity.post.new",
        status: "active",
        access: 0,
        user_id: post.user_id,
        group_id: later.id,
        post_id: post.id,
      });
      const second = await db.Post.create({
        ...common,
        name: "Second",
        description: "Test",
        group_id: group.id,
      });
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(post.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () =>
          run({
            type: "anonymize-community-content",
            communityId: community.id,
            skipNotification: true,
          }),
        async (transaction) => {
          await db.sequelize.query("SET LOCAL lock_timeout = '750ms'", {
            transaction,
          });
          const options = { transaction, lock: transaction.LOCK.UPDATE };
          await db.AcActivity.findByPk(activity.id, options);
          await db.Post.findByPk(second.id, options);
        },
      );
      for (const row of [post, second, point, activity, groupOnly])
        assert.equal((await row.reload()).user_id, anonymous.id);
    },
  );
  await ctx.test(
    "a revision failure rolls back anonymization and emits only the error notice",
    async (t) => {
      const start = jobs.length;
      t.mock.method(db.PointRevision, "update", async () => {
        throw new Error("revision error");
      });
      await assert.rejects(
        run({ type: "anonymize-community-content", ...request }),
        /revision error/,
      );
      assert.equal(jobs.length, start + 1);
      assert.partialDeepStrictEqual(jobs.at(-1), {
        data: {
          workData: { object: { type: "anonymizeCommunityContentError" } },
        },
      });
      assert.equal((await post.reload()).user_id, author.id);
      assert.equal(post.data?.contact?.email, "private@example.invalid");
      assert.equal((await activity.reload()).user_id, author.id);
      assert.equal((await vote.reload()).user_id, user.id);
    },
  );
  await ctx.test(
    "anonymization covers direct community points, revisions and votes without crossing communities",
    async () => {
      const start = jobs.length;
      await run({ type: "anonymize-community-content", ...request });
      for (const row of [post, point, direct, vote, revision]) {
        await row.reload();
        assert.equal(row.user_id, anonymous.id);
        assert.equal(row.ip_address, "127.0.0.1");
      }
      assert.deepEqual(post.data, { contact: {}, keep: true });
      assert.deepEqual((await activity.reload()).actor, {
        userId: anonymous.id,
      });
      assert.equal((await outside.reload()).user_id, author.id);
      assert.equal(jobs.length, start + 1);
      assert.partialDeepStrictEqual(jobs.at(-1), {
        data: {
          workData: { object: { type: "anonymizeCommunityContentDone" } },
        },
      });
    },
  );
  await ctx.test(
    "community notices and anonymization follow stories and replies in the shared news group",
    async (t) => {
      const news = await db.Community.create({
        ...client,
        name: "Community news",
        hostname: "news-scope",
        domain_id: domain.id,
        user_id: user.id,
        access: 0,
      });
      const writer = (id: number) =>
        ({
          user: { id },
          clientIp: client.ip_address,
          useragent: { source: client.user_agent },
          body: {},
        }) as YpRequest;
      const storyIn = async (community_id?: number) => {
        const story = await resultOf<Point>((done) =>
          db.Point.createNewsStory(
            writer(author.id),
            {
              community_id,
              domain_id: domain.id,
              point: { content: "News headline" },
            },
            done,
          ),
        );
        assert.ok(story);
        return story;
      };
      const story = await storyIn(news.id);
      const otherStory = await storyIn(community.id);
      const domainStory = await storyIn();
      assert.ok(story.group_id);
      assert.equal(story.group_id, otherStory.group_id);
      assert.equal(story.group_id, domainStory.group_id);
      await completed((done) =>
        db.Point.createComment(
          writer(user.id),
          {
            parent_point_id: story.id,
            comment: { content: "A news reply" },
          },
          done,
        ),
      );
      const reply = await db.Point.findOne({
        where: { parent_point_id: story.id },
        rejectOnEmpty: true,
      });
      const quality = await db.PointQuality.create({
        ...client,
        point_id: reply.id,
        user_id: author.id,
        status: "active",
        value: 1,
      });
      assert.equal(reply.group_id, story.group_id);
      await t.test(
        "each author receives only their own news items",
        async () => {
          const start = jobs.length;
          await run({ type: "notify-community-users", communityId: news.id });
          const notices = jobs.slice(start).map(
            ({ data }) =>
              (
                data as {
                  workData: { userId: number; object: { pointIds: number[] } };
                }
              ).workData,
          );
          assert.equal(notices.length, 2);
          assert.deepEqual(
            notices.find((n) => n.userId === author.id)?.object.pointIds,
            [story.id],
          );
          assert.deepEqual(
            notices.find((n) => n.userId === user.id)?.object.pointIds,
            [reply.id],
          );
        },
      );
      const revisions = [
        ...(await story.getPointRevisions()),
        ...(await reply.getPointRevisions()),
      ];
      assert.equal(revisions.length, 2);
      await run({
        type: "anonymize-community-content",
        communityId: news.id,
        skipNotification: true,
      });
      for (const row of [story, reply, quality, ...revisions]) {
        await row.reload();
        assert.equal(row.user_id, anonymous.id);
        assert.equal(row.ip_address, "127.0.0.1");
      }
      for (const row of [otherStory, domainStory]) {
        assert.equal((await row.reload()).user_id, author.id);
        assert.equal(row.ip_address, client.ip_address);
        assert.equal((await row.getPointRevisions())[0].user_id, author.id);
      }
    },
  );
  await ctx.test(
    "point moderation keeps other actors intact until explicitly anonymizing the whole discussion",
    async () => {
      const own = await db.AcActivity.create({
        type: "activity.point.new",
        status: "active",
        access: 0,
        point_id: point.id,
        post_id: post.id,
        user_id: author.id,
        actor: { userId: author.id },
      });
      const other = await db.AcActivity.create({
        type: "activity.point.helpful.new",
        status: "active",
        access: 0,
        point_id: point.id,
        post_id: post.id,
        user_id: user.id,
        actor: { userId: user.id },
      });
      await run({
        type: "anonymize-point-activities",
        pointId: point.id,
        userId: author.id,
      });
      assert.equal((await own.reload()).user_id, anonymous.id);
      assert.deepEqual(own.actor, { userId: anonymous.id });
      assert.equal((await other.reload()).user_id, user.id);
      assert.deepEqual(other.actor, { userId: user.id });
      await run({
        type: "anonymize-post-content",
        postId: post.id,
        skipNotification: true,
      });
      assert.equal((await other.reload()).user_id, anonymous.id);
      assert.deepEqual(other.actor, { userId: anonymous.id });
    },
  );
  await ctx.test(
    "whole-post anonymization follows point-only activities without overriding an explicit post or skipActivities",
    async () => {
      const subject = await deletionFixture(fixture, "whole-post-links");
      const fields = {
        type: "activity.point.comment.new",
        status: "active",
        access: 0,
        user_id: author.id,
        actor: { userId: author.id, name: author.name },
      };
      const legacy = await db.AcActivity.create({
        ...fields,
        point_id: subject.point.id,
        post_id: null,
      });
      const inactive = await db.AcActivity.create({
        ...fields,
        status: "inactive",
        point_id: subject.point.id,
        post_id: null,
      });
      const deleted = await db.AcActivity.create({
        ...fields,
        deleted: true,
        point_id: subject.point.id,
        post_id: null,
      });
      const other = await db.AcActivity.create({
        ...fields,
        point_id: subject.point.id,
        post_id: post.id,
      });
      const unrelated = await db.AcActivity.create({
        ...fields,
        point_id: point.id,
        post_id: null,
      });
      const job = {
        type: "anonymize-post-content",
        postId: subject.post.id,
        skipNotification: true,
      } as const;
      await run({ ...job, skipActivities: true });
      assert.equal((await legacy.reload()).user_id, author.id);
      assert.deepEqual(legacy.actor, fields.actor);
      await run(job);
      for (const row of [other, unrelated]) {
        assert.equal((await row.reload()).user_id, author.id);
        assert.deepEqual(row.actor, fields.actor);
      }
      assert.equal((await legacy.reload()).user_id, anonymous.id);
      assert.deepEqual(legacy.actor, { userId: anonymous.id });
      const hidden = await db.AcActivity.unscoped().findByPk(inactive.id, {
        rejectOnEmpty: true,
      });
      assert.equal(hidden.status, "inactive");
      assert.equal(hidden.user_id, anonymous.id);
      assert.deepEqual(hidden.actor, { userId: anonymous.id });
      assert.equal(
        (await db.AcActivity.unscoped().findByPk(deleted.id))?.user_id,
        author.id,
      );
    },
  );
  await ctx.test(
    "a queued whole-post anonymization still covers the discussion after blocking",
    async () => {
      const subject = await deletionFixture(
        fixture,
        "blocked-before-anonymization",
      );
      const { post, point, vote, quality, activity } = subject;
      const postRevision = await db.PostRevision.create({
        post_id: post.id,
        user_id: post.user_id,
        name: post.name,
        description: post.description,
      });
      const pointRevision = await db.PointRevision.create({
        ...client,
        point_id: point.id,
        user_id: point.user_id,
        content: point.content,
        status: point.status,
        value: point.value,
      });
      const job = {
        type: "anonymize-post-content",
        postId: post.id,
        userId: user.id,
        useNotification: true,
      } as const;
      await post.update({
        status: "blocked",
        data: { contact: { email: "private@example.invalid" }, keep: true },
      });
      const hidden = await db.Point.create({
        ...common,
        status: "blocked",
        post_id: post.id,
        content: "Also blocked",
        value: 1,
      });
      const hiddenVote = await db.PointQuality.create({
        ...client,
        user_id: user.id,
        point_id: hidden.id,
        value: 1,
        status: "active",
      });
      assert.equal(await db.Post.findByPk(post.id), null);
      const before = jobs.length;
      await run(job);
      for (const row of [vote, point, pointRevision, quality, hiddenVote]) {
        await row.reload();
        assert.equal(row.user_id, anonymous.id);
        assert.equal(row.ip_address, "127.0.0.1");
      }
      assert.equal((await postRevision.reload()).user_id, anonymous.id);
      assert.equal((await activity.reload()).user_id, anonymous.id);
      const reply = await db.Point.unscoped().findByPk(hidden.id, {
        rejectOnEmpty: true,
      });
      assert.equal(reply.status, "blocked");
      assert.equal(reply.user_id, anonymous.id);
      const blocked = await db.Post.unscoped().findByPk(post.id, {
        rejectOnEmpty: true,
      });
      assert.equal(blocked.status, "blocked");
      assert.equal(blocked.user_id, anonymous.id);
      assert.equal(blocked.ip_address, "127.0.0.1");
      assert.deepEqual(blocked.data, { contact: {}, keep: true });
      assert.equal(jobs.length, before + 1);
      assert.partialDeepStrictEqual(jobs.at(-1), {
        data: { workData: { object: { type: "anonymizePostContentDone" } } },
      });
      assert.equal((await outside.reload()).user_id, author.id);
    },
  );
  await ctx.test(
    "account anonymization locks the author's posts before votes and activities",
    async () => {
      const { post, author, vote, activity } = await deletionFixture(
        fixture,
        "anon-self-vote",
      );
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(post.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () => run({ type: "anonymize-user-content", userId: author.id }),
        async (transaction) => {
          await db.sequelize.query("SET LOCAL lock_timeout = '750ms'", {
            transaction,
          });
          const options = { transaction, lock: transaction.LOCK.UPDATE };
          await db.Endorsement.findByPk(vote.id, options);
          await db.AcActivity.findByPk(activity.id, options);
        },
      );
      for (const row of [post, vote, activity])
        assert.equal((await row.reload()).user_id, anonymous.id);
    },
  );
  await ctx.test(
    "account anonymization locks voted discussions in ID order and preserves other authors",
    async () => {
      const { post, vote, author, activity, point, quality } =
        await deletionFixture(fixture, "anon-voted-parent");
      await post.update({
        user_id: user.id,
        data: { contact: { email: "kept@example.invalid" } },
      });
      const own = await db.Post.create({
        ...common,
        user_id: author.id,
        name: "Owned post",
        description: "Later ID",
        group_id: group.id,
      });
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(post.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () => run({ type: "anonymize-user-content", userId: author.id }),
        async (transaction) => {
          await db.sequelize.query("SET LOCAL lock_timeout = '750ms'", {
            transaction,
          });
          const options = { transaction, lock: transaction.LOCK.UPDATE };
          await db.Post.findByPk(own.id, options);
          await db.Endorsement.findByPk(vote.id, options);
        },
      );
      for (const row of [own, vote, activity, quality])
        assert.equal((await row.reload()).user_id, anonymous.id);
      assert.equal((await point.reload()).user_id, user.id);
      assert.equal((await post.reload()).user_id, user.id);
      assert.deepEqual(post.data?.contact, { email: "kept@example.invalid" });
    },
  );
  for (const scope of ["point", "post", "group", "community"] as const) {
    await ctx.test(
      scope +
        " anonymization waits for the point before locking its quality vote",
      async () => {
        const { point, post, group, community, quality, activity } =
          await deletionFixture(fixture, "anon-point-lock-" + scope);
        const job: AnonymizationJob = {
          type: `anonymize-${scope}-content`,
          pointId: point.id,
          postId: post.id,
          groupId: group.id,
          communityId: community.id,
          skipNotification: true,
        };
        await overlap(
          db,
          (transaction) =>
            db.Point.findByPk(point.id, {
              transaction,
              lock: transaction.LOCK.UPDATE,
            }),
          () => run(job),
          async (transaction) => {
            // Model a quality change holding the point. SKIP LOCKED lets
            // us detect the opposite lock order without causing a deadlock.
            const options = {
              transaction,
              lock: transaction.LOCK.UPDATE,
              skipLocked: true,
            };
            assert.ok(await db.PointQuality.findByPk(quality.id, options));
            assert.ok(await db.AcActivity.findByPk(activity.id, options));
            await quality.update({ value: 1 }, { transaction });
          },
        );
        assert.equal((await quality.reload()).value, 1);
        for (const row of [point, quality, activity])
          assert.equal((await row.reload()).user_id, anonymous.id);
      },
    );
  }
  for (const scope of ["group", "community"] as const) {
    await ctx.test(
      scope +
        " anonymization retries the whole selection for an incoming discussion",
      async () => {
        const { movePosts } = await import("../../src/scripts/movePosts.js");
        const target = await deletionFixture(fixture, "anon-target-" + scope);
        const incoming = await deletionFixture(
          fixture,
          "anon-incoming-" + scope,
        );
        await overlap(
          db,
          (transaction) =>
            db.Post.findByPk(target.post.id, {
              transaction,
              lock: transaction.LOCK.UPDATE,
            }),
          () =>
            run({
              type: `anonymize-${scope}-content`,
              groupId: target.group.id,
              communityId: target.community.id,
              skipNotification: true,
            }),
          () =>
            movePosts(
              db,
              [{ id: incoming.post.id, group_id: target.group.id }],
              false,
            ),
        );
        for (const row of [
          incoming.post,
          incoming.point,
          incoming.quality,
          incoming.vote,
          incoming.activity,
        ])
          assert.equal((await row.reload()).user_id, anonymous.id);
      },
    );
  }
  await ctx.test(
    "community anonymization orders direct news and group replies together",
    async () => {
      const news = await db.Point.create({
        ...common,
        content: "Earlier news",
        value: 0,
        content_type: db.Point.CONTENT_NEWS_STORY,
      });
      const target = await deletionFixture(fixture, "anon-news-order");
      const { community, point } = target;
      await news.update({ community_id: community.id });
      await overlap(
        db,
        (transaction) =>
          db.Point.findByPk(news.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () =>
          run({
            type: "anonymize-community-content",
            communityId: community.id,
            skipNotification: true,
          }),
        async (transaction) => {
          assert.ok(
            await db.Point.findByPk(point.id, {
              transaction,
              lock: transaction.LOCK.UPDATE,
              skipLocked: true,
            }),
          );
        },
      );
      for (const row of [news, point, target.quality])
        assert.equal((await row.reload()).user_id, anonymous.id);
    },
  );
  await ctx.test(
    "community anonymization abandons a group that changed owners before the post lock",
    async () => {
      const target = await deletionFixture(fixture, "anon-group-moved");
      const { post, point, quality, activity } = target;
      await point.update({ community_id: target.community.id });
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(post.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () =>
          run({
            type: "anonymize-community-content",
            communityId: target.community.id,
            skipNotification: true,
          }),
        (transaction) =>
          target.group.update({ community_id: community.id }, { transaction }),
      );
      for (const row of [post, point, quality, activity]) {
        const authorId = row.user_id;
        assert.equal((await row.reload()).user_id, authorId);
      }
    },
  );
  await ctx.test(
    "account anonymization locks the author's point before its quality vote",
    async () => {
      const { point, quality, author } = await deletionFixture(
        fixture,
        "anon-self-quality",
      );
      await point.update({ user_id: author.id });
      await overlap(
        db,
        (transaction) =>
          db.Point.findByPk(point.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () => run({ type: "anonymize-user-content", userId: author.id }),
        async (transaction) => {
          await db.sequelize.query("SET LOCAL lock_timeout = '750ms'", {
            transaction,
          });
          await db.PointQuality.findByPk(quality.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          });
        },
      );
      for (const row of [point, quality])
        assert.equal((await row.reload()).user_id, anonymous.id);
    },
  );
  await ctx.test(
    "user anonymization requires a target and leaves other contributors untouched",
    async () => {
      await assert.rejects(
        run({ type: "anonymize-user-content" }),
        /Invalid userId/,
      );
      const otherVote = await db.Endorsement.create({
        ...authored,
        post_id: outside.id,
        user_id: user.id,
        value: 1,
      });
      await run({ type: "anonymize-user-content", userId: author.id });
      assert.equal((await outside.reload()).user_id, anonymous.id);
      assert.equal((await otherVote.reload()).user_id, user.id);
    },
  );
}
