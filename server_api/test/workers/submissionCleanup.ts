import assert from "node:assert/strict";
import type { WorkerFixture } from "./index.js";
import { deletionFixture } from "./deletion.js";
import { overlap } from "./overlap.js";

export async function checkSubmissionCleanup(fixture: WorkerFixture) {
  const { ctx, db, user, jobs } = fixture;
  for (const level of ["group", "community"] as const) {
    await ctx.test(
      level +
        " cleanup removes counted survey responses and pending discussions, including their dependencies",
      async () => {
        const { groupContentCounts } =
          await import("../../src/utils/contentCounters.js");
        const { reportRows } =
          await import("../../src/services/engine/reports/reportRows.js");
        const {
          client,
          group,
          community,
          post,
          point,
          quality,
          vote,
          activity,
          run,
        } = await deletionFixture(fixture, "pending-" + level);
        const legacy = level === "community";
        await group.update({
          configuration: { allPostsBlockedByDefault: legacy },
        });
        await post.update({
          status: "blocked",
          data: legacy ? {} : { submittedBlocked: true },
        });
        await point.update({ status: "blocked" });
        await activity.update({
          status: "inactive",
          post_id: null,
          group_id: null,
        });
        const author = { ...client, user_id: user.id };
        const revision = await db.PostRevision.create({
          post_id: post.id,
          user_id: user.id,
          name: post.name,
          description: post.description,
        });
        const pointRevision = await db.PointRevision.create({
          ...author,
          point_id: point.id,
          content: point.content,
          value: point.value,
          status: "blocked",
        });
        const rating = await db.Rating.create({
          ...author,
          post_id: post.id,
          type_index: 1,
          value: 3,
        });
        const replyRating = await db.Rating.create({
          ...author,
          point_id: point.id,
          type_index: 2,
          value: 4,
        });
        const base = {
          ...author,
          group_id: group.id,
          status: "blocked",
          description: "",
          content_type: db.Post.CONTENT_IDEA,
        };
        const survey = await db.Post.create({
          ...base,
          name: "Private response",
          content_type: db.Post.CONTENT_SURVEY,
        });
        const moderated = await db.Post.create({
          ...base,
          name: "Blocked by a moderator",
          status_changed_at: new Date(),
          data: { submittedBlocked: true },
        });
        const moderatedReply = await db.Point.create({
          ...author,
          post_id: moderated.id,
          group_id: group.id,
          value: 1,
          status: "blocked",
          content: "Moderated",
        });
        const deleted = await db.Post.create({
          ...base,
          name: "Already removed",
          deleted: true,
          content_type: db.Post.CONTENT_SURVEY,
        });
        const other = await db.Group.create({
          name: "No premoderation",
          community_id: community.id,
          access: 0,
        });
        const unrelated = await db.Post.create({
          ...base,
          name: "Outside selection",
          group_id: other.id,
        });
        const before = jobs.length;
        assert.deepEqual(await groupContentCounts(group), {
          counter_posts: 2,
          counter_points: 1,
        });
        await run({
          type: `delete-${level}-content`,
          groupId: group.id,
          communityId: community.id,
          resetCounters: true,
        });
        assert.deepEqual(await groupContentCounts(group), {
          counter_posts: 0,
          counter_points: 0,
        });
        assert.deepEqual(
          (await reportRows(group)).map((row) => row.id),
          [moderated.id],
        );
        for (const row of [post, survey])
          assert.equal(
            (await db.Post.unscoped().findByPk(row.id))?.deleted,
            true,
          );
        assert.equal(
          (await db.Point.unscoped().findByPk(point.id))?.deleted,
          true,
        );
        assert.equal(
          (await db.AcActivity.unscoped().findByPk(activity.id))?.deleted,
          true,
        );
        assert.equal(await db.PostRevision.findByPk(revision.id), null);
        assert.equal(await db.PointRevision.findByPk(pointRevision.id), null);
        assert.equal(await db.Endorsement.findByPk(vote.id), null);
        assert.equal(await db.PointQuality.findByPk(quality.id), null);
        assert.equal(await db.Rating.findByPk(rating.id), null);
        assert.equal(await db.Rating.findByPk(replyRating.id), null);
        assert.equal(
          (await db.Point.unscoped().findByPk(moderatedReply.id))?.deleted,
          false,
        );
        assert.equal(
          (await db.Post.unscoped().findByPk(unrelated.id))?.deleted,
          false,
        );
        assert.deepEqual(
          (await db.Post.unscoped().findByPk(deleted.id))?.updated_at,
          deleted.updated_at,
        );
        const updates = jobs.slice(before).map((job) => job.data);
        assert.deepEqual(updates.slice(0, 3), [
          { type: "update-collection", pointId: point.id },
          { type: "update-collection", postId: post.id },
          { type: "update-collection", postId: survey.id },
        ]);
        assert.equal(updates.length, level === "group" ? 3 : 5);
        if (level === "group") {
          const { undeleteGroupAndAllContent } =
            await import("../../src/scripts/undeleteGroupAndAllContent.js");
          await undeleteGroupAndAllContent(db, [String(group.id)]);
          assert.equal(
            (await db.Post.unscoped().findByPk(post.id))?.status,
            "blocked",
          );
          assert.equal(
            (await db.PostRevision.findByPk(revision.id))?.name,
            post.name,
          );
          assert.equal(
            (await db.PointRevision.findByPk(pointRevision.id))?.status,
            "blocked",
          );
        }
      },
    );
  }
  for (const change of ["survey", "initial point", "legacy setting"] as const)
    await ctx.test(
      "cleanup rechecks a concurrent " + change + " after locking its group",
      async () => {
        const {
          group,
          post,
          point: existing,
          run,
          client,
        } = await deletionFixture(
          fixture,
          "pending-race-" + change.replace(" ", "-"),
        );
        const idea = {
          ...client,
          user_id: user.id,
          group_id: group.id,
          status: "blocked",
        };
        if (change !== "survey")
          await post.update({
            status: "blocked",
            data: change === "initial point" ? { submittedBlocked: true } : {},
          });
        const pending =
          change === "initial point"
            ? await db.Point.create({
                ...idea,
                post_id: post.id,
                content: "First point",
                value: 1,
                deleted: true,
              })
            : undefined;
        let id: number | undefined;
        const before = jobs.length;
        await overlap(
          db,
          (transaction) =>
            db.Group.findByPk(group.id, {
              transaction,
              lock: transaction.LOCK.NO_KEY_UPDATE,
            }),
          () =>
            run({
              type: "delete-group-content",
              groupId: group.id,
              resetCounters: true,
            }),
          async (transaction) => {
            if (change === "survey") {
              const survey = await db.Post.create(
                {
                  ...idea,
                  name: "Late survey",
                  description: "",
                  content_type: db.Post.CONTENT_SURVEY,
                },
                { transaction },
              );
              id = survey.id;
            } else if (pending) {
              await pending.update({ deleted: false }, { transaction });
              id = pending.id;
            } else {
              await group.update(
                { configuration: { allPostsBlockedByDefault: true } },
                { transaction },
              );
              id = post.id;
            }
          },
        );
        assert.ok(id);
        const point = change === "initial point";
        const row = point
          ? await db.Point.unscoped().findByPk(id)
          : await db.Post.unscoped().findByPk(id);
        assert.equal(row?.deleted, true);
        assert.deepEqual(
          jobs.slice(before).map(({ data }) => data),
          [
            { type: "update-collection", pointId: existing.id },
            ...(point ? [{ type: "update-collection", pointId: id }] : []),
            { type: "update-collection", postId: post.id },
            ...(change === "survey"
              ? [{ type: "update-collection", postId: id }]
              : []),
          ],
        );
      },
    );
  await ctx.test(
    "community cleanup reselects legacy submissions when two review settings swap without changing the total",
    async () => {
      const { group, community, post, point, client, run } =
        await deletionFixture(fixture, "cleanup-settings");
      const other = await db.Group.create({
        name: "Incoming",
        community_id: community.id,
        access: 0,
      });
      await group.update({ configuration: { allPostsBlockedByDefault: true } });
      await post.update({ status: "blocked" });
      await point.update({ status: "blocked" });
      const incoming = await db.Post.create({
        ...client,
        user_id: user.id,
        group_id: other.id,
        status: "blocked",
        name: "Pending",
        description: "",
        content_type: db.Post.CONTENT_IDEA,
      });
      const before = jobs.length;
      await overlap(
        db,
        (transaction) =>
          db.Group.findByPk(group.id, {
            lock: transaction.LOCK.NO_KEY_UPDATE,
            transaction,
          }),
        () =>
          run({ type: "delete-community-content", communityId: community.id }),
        async (transaction) => {
          await group.update(
            { configuration: { allPostsBlockedByDefault: false } },
            { transaction },
          );
          await other.update(
            { configuration: { allPostsBlockedByDefault: true } },
            { transaction },
          );
        },
      );
      assert.equal(
        (await db.Post.unscoped().findByPk(post.id))?.deleted,
        false,
      );
      assert.equal(
        (await db.Point.unscoped().findByPk(point.id))?.deleted,
        false,
      );
      assert.equal(
        (await db.Post.unscoped().findByPk(incoming.id))?.deleted,
        true,
      );
      assert.deepEqual(
        jobs.slice(before).map((job) => job.data),
        [
          { type: "update-collection", postId: incoming.id },
          { type: "update-collection", groupId: group.id },
          { type: "update-collection", groupId: other.id },
        ],
      );
    },
  );
  await ctx.test(
    "a failed cleanup of a hidden group's pending discussion rolls back its dependencies and jobs",
    async (t) => {
      const { group, post, point, client, vote, quality, activity, run } =
        await deletionFixture(fixture, "cleanup-pending-rollback");
      await group.update({
        configuration: { allPostsBlockedByDefault: true },
        deleted: true,
      });
      await post.update({ status: "blocked" });
      await point.update({ status: "blocked" });
      const revision = await db.PointRevision.create({
        ...client,
        user_id: user.id,
        point_id: point.id,
        content: point.content,
        value: 1,
        status: "blocked",
      });
      const before = jobs.length;
      const failure = t.mock.method(db.Endorsement, "update", async () => {
        throw new Error("Vote cleanup failed");
      });
      const clear = () =>
        run({ type: "delete-group-content", groupId: group.id });
      await assert.rejects(clear(), /Vote cleanup failed/);
      failure.mock.restore();
      assert.equal(
        (await db.Post.unscoped().findByPk(post.id))?.deleted,
        false,
      );
      assert.equal(
        (await db.Point.unscoped().findByPk(point.id))?.deleted,
        false,
      );
      for (const row of [vote, quality, activity, revision])
        assert.equal((await row.reload()).deleted, false);
      assert.equal(jobs.length, before);
      await clear();
      assert.equal((await db.Post.unscoped().findByPk(post.id))?.deleted, true);
      assert.equal(
        (await db.Point.unscoped().findByPk(point.id))?.deleted,
        true,
      );
      assert.equal(jobs.length, before + 2);
      await clear();
      assert.equal(jobs.length, before + 2);
    },
  );
}
