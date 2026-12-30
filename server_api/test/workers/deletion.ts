import assert from "node:assert/strict";
import type { WorkerFixture } from "./index.js";
import { completed } from "../../src/utils/callback.js";
import { overlap } from "./overlap.js";
import type { DeletionJob } from "../../src/services/workers/jobTypes.js";

export async function deletionFixture(
  { db, user }: WorkerFixture,
  slug: string,
) {
  const { default: worker } =
    await import("../../src/services/workers/deletions.js");
  const run = (job: DeletionJob) =>
    completed((done) => worker.process(job, done));
  const client = { ip_address: "192.0.2.30", user_agent: "test" };
  const domain = await db.Domain.create({
    ...client,
    name: slug,
    domain_name: slug + ".invalid",
    default_locale: "en",
    access: 0,
  });
  const community = await db.Community.create({
    ...client,
    name: slug,
    hostname: slug,
    domain_id: domain.id,
    user_id: user.id,
    access: 0,
  });
  const group = await db.Group.create({
    name: slug,
    user_id: user.id,
    community_id: community.id,
    access: 0,
  });
  const author = await db.User.create({
    name: "Contributor",
    status: "active",
  });
  const common = {
    ...client,
    group_id: group.id,
    user_id: author.id,
    content_type: 0,
    status: "published",
  };
  const post = await db.Post.create({
    ...common,
    name: "Target",
    description: "Test",
    counter_points: 1,
    counter_endorsements_up: 1,
  });
  const point = await db.Point.create({
    ...common,
    user_id: user.id,
    post_id: post.id,
    content: "Reply",
    value: 1,
    counter_quality_down: 1,
  });
  const vote = await db.Endorsement.create({
    ...client,
    user_id: author.id,
    post_id: post.id,
    value: 1,
    status: "active",
  });
  const quality = await db.PointQuality.create({
    ...client,
    user_id: author.id,
    point_id: point.id,
    value: -1,
    status: "active",
  });
  const activity = await db.AcActivity.create({
    type: "activity.point.new",
    status: "active",
    access: 0,
    user_id: author.id,
    domain_id: domain.id,
    community_id: community.id,
    group_id: group.id,
    post_id: post.id,
    point_id: point.id,
  });
  return {
    client,
    domain,
    community,
    group,
    author,
    post,
    point,
    vote,
    quality,
    activity,
    run,
  };
}

export async function checkDeletion(fixture: WorkerFixture) {
  const { ctx, db, user, jobs } = fixture;
  await ctx.test(
    "clearing a live folder removes its own discussion and preserves child totals through the root",
    async () => {
      const { group, community, domain, post, point, author, client, run } =
        await deletionFixture(fixture, "clear-live-folder");
      const base = { community_id: community.id, access: 0 };
      const root = await db.Group.create({
        ...base,
        name: "Root",
        is_group_folder: true,
        counter_users: 2,
      });
      const folder = await db.Group.create({
        ...base,
        name: "Clear me",
        is_group_folder: true,
        in_group_folder_id: root.id,
        counter_posts: 2,
        counter_points: 1,
        counter_users: 2,
      });
      await group.update({
        in_group_folder_id: folder.id,
        counter_posts: 1,
        counter_points: 1,
        counter_users: 2,
      });
      await group.addGroupUsers([user, author]);
      await db.Group.create({
        ...base,
        name: "Sibling",
        in_group_folder_id: root.id,
        counter_posts: 3,
        counter_points: 5,
      });
      const direct = await db.Post.create({
        ...client,
        name: "Legacy folder discussion",
        description: "",
        user_id: author.id,
        group_id: folder.id,
        status: "published",
        content_type: db.Post.CONTENT_IDEA,
      });
      const clear = () =>
        run({
          type: "delete-group-content",
          groupId: folder.id,
          resetCounters: true,
        });
      await clear();
      await clear();
      assert.equal(await db.Post.findByPk(direct.id), null);
      assert.ok(await db.Post.findByPk(post.id));
      assert.ok(await db.Point.findByPk(point.id));
      for (const row of [group, folder]) {
        await row.reload();
        assert.deepEqual(
          [row.counter_posts, row.counter_points, row.counter_users],
          [1, 1, 2],
          row.name,
        );
      }
      for (const row of [root, community, domain]) {
        await row.reload();
        assert.deepEqual(
          [row.counter_posts, row.counter_points],
          [4, 6],
          row.name,
        );
      }
      assert.equal(root.counter_users, 2);
      // The remove-group endpoint hides the folder before running the same job.
      await folder.update({ deleted: true });
      await clear();
      const hidden = await db.Group.unscoped().findByPk(folder.id, {
        rejectOnEmpty: true,
      });
      assert.deepEqual(
        [hidden.counter_posts, hidden.counter_points, hidden.counter_users],
        [0, 0, 0],
      );
      await root.reload();
      assert.deepEqual(
        [root.counter_posts, root.counter_points, root.counter_users],
        [3, 5, 1],
      );
      assert.equal((await group.reload()).counter_posts, 1);
    },
  );
  await ctx.test(
    "deleting a nested group drops only its exclusive members from both ancestors",
    async () => {
      const { group, community, author, run } = await deletionFixture(
        fixture,
        "remove-leaf",
      );
      const base = { community_id: community.id, access: 0 };
      const folder = {
        ...base,
        is_group_folder: true,
        counter_posts: 3,
        counter_points: 4,
        counter_users: 3,
      };
      const root = await db.Group.create({ ...folder, name: "Root" });
      const branch = await db.Group.create({
        ...folder,
        name: "Branch",
        in_group_folder_id: root.id,
      });
      const peer = await db.User.create({
        name: "Remaining member",
        status: "active",
      });
      const sibling = await db.Group.create({
        ...base,
        name: "Survivor",
        in_group_folder_id: branch.id,
        counter_posts: 2,
        counter_points: 3,
      });
      await sibling.addGroupUsers([user, peer]);
      await group.update({ in_group_folder_id: branch.id, counter_users: 2 });
      await group.addGroupUsers([author, user]);
      const clear = () =>
        run({
          type: "delete-group-content",
          groupId: group.id,
          resetCounters: true,
        });
      // A content-only clear must leave existing membership totals untouched.
      await root.update({ counter_users: 7 });
      await clear();
      assert.equal((await group.reload()).counter_users, 2);
      assert.equal((await branch.reload()).counter_users, 3);
      assert.equal((await root.reload()).counter_users, 7);
      await group.update({ deleted: true });
      await clear();
      await clear();
      for (const parent of [branch, root]) {
        await parent.reload();
        assert.deepEqual(
          [parent.counter_posts, parent.counter_points, parent.counter_users],
          [2, 3, 2],
        );
      }
    },
  );
  for (const level of ["post", "group", "community"] as const) {
    await ctx.test(
      "clearing " +
        level +
        " content recounts surviving discussions through the owning domain",
      async () => {
        const { group, community, domain, post, client, run } =
          await deletionFixture(fixture, "clear-" + level);
        const base = { community_id: community.id, access: 0 };
        const folder = await db.Group.create({
          ...base,
          name: "Folder",
          is_group_folder: true,
          counter_posts: 1,
          counter_points: 3,
        });
        await group.update({
          in_group_folder_id: folder.id,
          counter_posts: 1,
          counter_points: 3,
          counter_users: 12,
        });
        await db.Group.create({
          ...base,
          name: "Sibling",
          counter_posts: 2,
          counter_points: 4,
        });
        await db.Community.create({
          ...client,
          name: "Other",
          hostname: "unaffected-" + level,
          access: 0,
          domain_id: domain.id,
          user_id: user.id,
          counter_posts: 7,
          counter_points: 9,
        });
        await community.update({
          counter_posts: 3,
          counter_points: 7,
          counter_users: 15,
        });
        await domain.update({
          counter_posts: 10,
          counter_points: 16,
          counter_users: 21,
        });
        const story = {
          ...client,
          group_id: group.id,
          user_id: user.id,
          value: 0,
          content_type: db.Point.CONTENT_NEWS_STORY,
          status: "published",
        };
        const standalone = await db.Point.create({
          ...story,
          content: "Standalone",
        });
        await db.Point.create({
          ...story,
          post_id: post.id,
          content: "Announcement",
        });
        await run({
          type: `delete-${level}-content`,
          resetCounters: true,
          postId: post.id,
          groupId: group.id,
          communityId: community.id,
        });
        const kept = level === "post" ? 1 : 0;
        if (level !== "community") {
          for (const row of [group, folder]) {
            await row.reload();
            assert.deepEqual(
              [row.counter_posts, row.counter_points],
              [kept, kept],
            );
          }
          assert.equal(
            !!(await db.Point.findByPk(standalone.id)),
            level === "post",
          );
        }
        const posts = level === "community" ? 0 : 2 + kept;
        const points = level === "community" ? 0 : 4 + kept;
        await community.reload();
        assert.deepEqual(
          [community.counter_posts, community.counter_points],
          [posts, points],
        );
        if (level !== "community") assert.equal(community.counter_users, 15);
        await domain.reload();
        assert.deepEqual(
          [domain.counter_posts, domain.counter_points],
          [7 + posts, 9 + points],
        );
        assert.equal(domain.counter_users, 21);
      },
    );
  }
  await ctx.test(
    "a failed domain recount rolls back cleared discussion content and deferred jobs",
    async () => {
      const { post, point, group, community, domain, activity, quality, run } =
        await deletionFixture(fixture, "clear-failed");
      const totals = { counter_posts: 1, counter_points: 1 };
      await group.update(totals);
      await community.update(totals);
      await domain.update(totals);
      const before = jobs.length;
      const hook = "failDomainRecount";
      db.Domain.addHook("beforeUpdate", hook, () => {
        throw new Error("Recount failed");
      });
      try {
        await assert.rejects(
          run({
            type: "delete-post-content",
            postId: post.id,
            resetCounters: true,
          }),
          /Recount failed/,
        );
      } finally {
        db.Domain.removeHook("beforeUpdate", hook);
      }
      for (const row of [point, quality, activity])
        assert.equal((await row.reload()).deleted, false);
      for (const row of [post, group, community, domain])
        assert.equal((await row.reload()).counter_points, 1);
      assert.equal(jobs.length, before);
    },
  );
  await ctx.test(
    "deleting a discussion retains the parent, resets counters and schedules updates only after commit",
    async () => {
      const { post, point, quality, vote, activity, run } =
        await deletionFixture(fixture, "discussion");
      const before = jobs.length;
      await run({
        type: "delete-post-content",
        postId: String(post.id),
        resetCounters: true,
        useNotification: true,
        userId: user.id,
      });
      assert.partialDeepStrictEqual((await post.reload()).toJSON(), {
        counter_points: 0,
        counter_endorsements_up: 0,
        deleted: false,
      });
      assert.equal(
        (await db.Point.unscoped().findByPk(point.id))?.deleted,
        true,
      );
      assert.equal(
        (await db.PointQuality.unscoped().findByPk(quality.id))?.deleted,
        true,
      );
      assert.equal(
        (await db.Endorsement.unscoped().findByPk(vote.id))?.deleted,
        true,
      );
      assert.equal(
        (await db.AcActivity.unscoped().findByPk(activity.id))?.deleted,
        true,
      );
      assert.partialDeepStrictEqual(jobs[before], {
        name: "process-similarities",
        data: { pointId: point.id },
        options: { delay: 10000 },
      });
      assert.partialDeepStrictEqual(jobs[before + 1], {
        name: "delayed-job",
        data: {
          workData: {
            object: { type: "deletePostContentDone", offerReload: true },
          },
        },
      });
    },
  );
  await ctx.test(
    "group cleanup waits for a post move and leaves the moved discussion intact",
    async () => {
      const { movePost } =
        await import("../../src/services/engine/posts/movePost.js");
      const {
        domain,
        community,
        group,
        post,
        point,
        activity,
        vote,
        quality,
        run,
      } = await deletionFixture(fixture, "concurrent-move");
      const destination = await db.Group.create({
        community_id: community.id,
        name: "Destination",
        access: 0,
      });
      const before = jobs.length;
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(post.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () => run({ type: "delete-group-content", groupId: group.id }),
        async (transaction) => {
          // The waiting deletion must not already hold any dependency locks.
          await db.sequelize.query("SET LOCAL lock_timeout = '750ms'", {
            transaction,
          });
          await movePost(
            post,
            {
              group_id: destination.id,
              community_id: community.id,
              domain_id: domain.id,
            },
            transaction,
          );
        },
      );
      for (const row of [post, point, activity]) {
        await row.reload();
        assert.equal(row.deleted, false);
        assert.equal(row.group_id, destination.id);
      }
      assert.equal((await vote.reload()).deleted, false);
      assert.equal((await quality.reload()).deleted, false);
      assert.equal(jobs.length, before);
    },
  );
  await ctx.test(
    "group cleanup retries an incoming discussion before changing activities or counters",
    async () => {
      const { movePosts } = await import("../../src/scripts/movePosts.js");
      const target = await deletionFixture(fixture, "cleanup-target");
      const incoming = await deletionFixture(fixture, "cleanup-incoming");
      const before = jobs.length;
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(target.post.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () =>
          target.run({
            type: "delete-group-content",
            groupId: target.group.id,
            resetCounters: true,
          }),
        // The cleanup's first post query already has its snapshot.
        () =>
          movePosts(
            db,
            [{ id: incoming.post.id, group_id: target.group.id }],
            false,
          ),
      );
      for (const row of [target, incoming]) {
        assert.equal(await db.Post.findByPk(row.post.id), null);
        assert.equal(await db.Point.findByPk(row.point.id), null);
        assert.equal(await db.AcActivity.findByPk(row.activity.id), null);
        assert.equal(await db.Endorsement.findByPk(row.vote.id), null);
        assert.equal(await db.PointQuality.findByPk(row.quality.id), null);
      }
      assert.equal((await target.group.reload()).counter_posts, 0);
      assert.deepEqual(
        jobs.slice(before).map((job) => job.data),
        [
          { type: "update-collection", pointId: target.point.id },
          { type: "update-collection", pointId: incoming.point.id },
          { type: "update-collection", postId: target.post.id },
          { type: "update-collection", postId: incoming.post.id },
        ],
      );
    },
  );
  await ctx.test(
    "cleanup rechecks incoming news even for a hidden group without a counter reset",
    async () => {
      const { group, post, point, client, run } = await deletionFixture(
        fixture,
        "cleanup-hidden",
      );
      await group.update({ deleted: true });
      const before = jobs.length;
      let storyId: number | undefined;
      await overlap(
        db,
        (transaction) =>
          db.Group.unscoped().findByPk(group.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          }),
        () => run({ type: "delete-group-content", groupId: group.id }),
        async (transaction) => {
          const story = await db.Point.create(
            {
              ...client,
              group_id: group.id,
              user_id: user.id,
              status: "published",
              content_type: db.Point.CONTENT_NEWS_STORY,
              content: "New",
              value: 0,
            },
            { transaction },
          );
          storyId = story.id;
        },
      );
      assert.ok(storyId);
      assert.equal(await db.Point.findByPk(storyId), null);
      assert.deepEqual(
        jobs.slice(before).map((job) => job.data),
        [
          { type: "update-collection", pointId: point.id },
          { type: "update-collection", pointId: storyId },
          { type: "update-collection", postId: post.id },
        ],
      );
    },
  );
  await ctx.test(
    "clearing a group with only news and comments removes their dependencies and stays empty after recount",
    async () => {
      const { countGroup } =
        await import("../../src/services/engine/content/membershipCounters.js");
      const other = await deletionFixture(fixture, "cleanup-news");
      const folder = await db.Group.create({
        name: "Parent folder",
        is_group_folder: true,
        community_id: other.community.id,
        counter_points: 2,
        access: 0,
      });
      const group = await db.Group.create({
        name: "News only",
        in_group_folder_id: folder.id,
        community_id: other.community.id,
        access: 0,
        counter_points: 2,
      });
      const data = {
        ...other.client,
        status: "published",
        user_id: user.id,
        group_id: group.id,
        value: 0,
      };
      const story = await db.Point.create({
        ...data,
        content: "Story",
        content_type: db.Point.CONTENT_NEWS_STORY,
      });
      const reply = await db.Point.create({
        ...data,
        content: "Reply",
        content_type: db.Point.CONTENT_COMMENT,
        parent_point_id: story.id,
      });
      const outside = await db.Point.create({
        ...data,
        content: "Elsewhere",
        group_id: other.group.id,
      });
      const comment = {
        ...other.client,
        point_id: reply.id,
        user_id: user.id,
        status: "active",
        value: 1,
      };
      const revision = await db.PointRevision.create({
        ...comment,
        content: "Reply",
      });
      const quality = await db.PointQuality.create(comment);
      const event = await db.AcActivity.create({
        point_id: reply.id,
        type: "activity.point.new",
        user_id: user.id,
        access: 0,
        status: "active",
      });
      const before = jobs.length;
      await other.run({
        type: "delete-group-content",
        groupId: group.id,
        resetCounters: true,
      });
      assert.equal(await db.Point.findByPk(story.id), null);
      assert.equal(await db.Point.findByPk(reply.id), null);
      assert.equal(await db.PointQuality.findByPk(quality.id), null);
      assert.equal(await db.PointRevision.findByPk(revision.id), null);
      assert.equal(await db.AcActivity.findByPk(event.id), null);
      assert.ok(await db.Point.findByPk(outside.id));
      assert.ok(await db.Point.findByPk(other.point.id));
      assert.equal((await folder.reload()).counter_points, 0);
      await db.sequelize.transaction((transaction) =>
        countGroup(group.id, transaction, false),
      );
      assert.equal((await group.reload()).counter_points, 0);
      assert.deepEqual(
        jobs.slice(before).map((job) => job.data),
        [
          { type: "update-collection", pointId: story.id },
          { type: "update-collection", pointId: reply.id },
        ],
      );
    },
  );
  await ctx.test(
    "community cleanup reselects its groups after a concurrent ownership swap",
    async () => {
      const { moveGroupToCommunity } =
        await import("../../src/scripts/moveGroupToCommunity.js");
      const moved = await deletionFixture(fixture, "cleanup-moving");
      const incoming = await deletionFixture(fixture, "cleanup-replacement");
      const before = jobs.length;
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(moved.post.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () =>
          moved.run({
            type: "delete-community-content",
            communityId: moved.community.id,
            resetCounters: true,
          }),
        async () => {
          // The worker has selected its groups and is waiting for the first
          // post. Swap two groups so a count alone cannot detect the change.
          await moveGroupToCommunity(db, [
            String(moved.group.id),
            String(incoming.community.id),
          ]);
          await moveGroupToCommunity(db, [
            String(incoming.group.id),
            String(moved.community.id),
          ]);
        },
      );
      assert.equal(
        (await moved.group.reload()).community_id,
        incoming.community.id,
      );
      for (const record of [
        moved.group,
        moved.post,
        moved.point,
        moved.activity,
        moved.vote,
        moved.quality,
      ]) {
        assert.equal((await record.reload()).deleted, false);
      }
      assert.equal(await db.Group.findByPk(incoming.group.id), null);
      assert.equal(await db.Post.findByPk(incoming.post.id), null);
      assert.equal(await db.Point.findByPk(incoming.point.id), null);
      assert.equal(await db.AcActivity.findByPk(incoming.activity.id), null);
      assert.deepEqual(
        jobs.slice(before).map((job) => job.data),
        [
          { type: "update-collection", pointId: incoming.point.id },
          { type: "update-collection", postId: incoming.post.id },
          { type: "update-collection", groupId: incoming.group.id },
        ],
      );
    },
  );
  await ctx.test(
    "a historical community ID cannot delete an activity in another community's group",
    async () => {
      const old = await deletionFixture(fixture, "cleanup-legacy");
      const next = await deletionFixture(fixture, "cleanup-next");
      await old.group.update({ community_id: next.community.id });
      const direct = await db.AcActivity.create({
        community_id: old.community.id,
        domain_id: old.domain.id,
        user_id: old.author.id,
        status: "active",
        type: "activity.point.newsStory.new",
        access: 0,
      });
      await old.run({
        type: "delete-community-content",
        communityId: old.community.id,
      });
      assert.ok(await db.AcActivity.findByPk(old.activity.id));
      assert.equal(await db.AcActivity.findByPk(direct.id), null);
    },
  );
  await ctx.test(
    "community cleanup rolls back a failed cascade without leaving index jobs",
    async (t) => {
      const { community, group, post, point, run } = await deletionFixture(
        fixture,
        "rollback",
      );
      const before = jobs.length;
      t.mock.method(db.Group, "update", async () => {
        throw new Error("failed group cleanup");
      });
      await assert.rejects(
        run({
          type: "delete-community-content",
          communityId: community.id,
          resetCounters: true,
        }),
        /failed group cleanup/,
      );
      assert.equal((await group.reload()).deleted, false);
      assert.equal((await post.reload()).deleted, false);
      assert.equal((await point.reload()).deleted, false);
      assert.equal(jobs.length, before);
    },
  );
  await ctx.test(
    "community cleanup soft-deletes child groups and their discussions without removing the community",
    async () => {
      const { community, group, post, point, run } = await deletionFixture(
        fixture,
        "cleanup",
      );
      await run({
        type: "delete-community-content",
        communityId: community.id,
        resetCounters: true,
      });
      assert.equal((await community.reload()).counter_groups, 0);
      assert.equal(
        (await db.Group.unscoped().findByPk(group.id))?.deleted,
        true,
      );
      assert.equal((await db.Post.unscoped().findByPk(post.id))?.deleted, true);
      assert.equal(
        (await db.Point.unscoped().findByPk(point.id))?.deleted,
        true,
      );
    },
  );
  await ctx.test(
    "point cleanup distinguishes revisions from votes and rejects missing IDs",
    async () => {
      const { point, client, quality, run } = await deletionFixture(
        fixture,
        "point",
      );
      const revision = await db.PointRevision.create({
        ...client,
        status: "active",
        user_id: user.id,
        point_id: point.id,
        content: "Reply",
        value: 1,
      });
      await assert.rejects(
        run({ type: "delete-point-content" }),
        /Invalid pointId/,
      );
      await run({ type: "delete-point-content", pointId: point.id });
      assert.equal((await revision.reload()).deleted, false);
      assert.equal(await db.PointQuality.findByPk(quality.id), null);
      await run({ type: "delete-point-activities", pointId: point.id });
      assert.equal(
        (await db.PointRevision.unscoped().findByPk(revision.id))?.deleted,
        true,
      );
    },
  );
}
