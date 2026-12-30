import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { JobsOptions } from "bullmq";
import type { BulkTemplates } from "../../src/models/documents.js";
import type { WorkerFixture } from "../workers/index.js";
import { overlap } from "../workers/overlap.js";
import { deletionFixture } from "../workers/deletion.js";
import { statusEntry } from "../../src/models/bulk_status_update.js";
import { completed } from "../../src/utils/callback.js";

export async function checkBulkCommands(fixture: WorkerFixture) {
  const { db, user, ctx, jobs } = fixture;
  const { performUpdate } =
    await import("../../src/scripts/bulkStatusUpdates/performUpdate.js");
  const { performUpdateForStatus } =
    await import("../../src/scripts/bulkStatusUpdates/performUpdateForStatus.js");
  const { performUpdateForGroup } =
    await import("../../src/scripts/bulkStatusUpdates/performUpdateForGroup.js");
  const { mergeLatestPostsToUpdate } =
    await import("../../src/scripts/bulkStatusUpdates/mergeLatestPostsToUpdate.js");
  const { default: queue } =
    await import("../../src/services/workers/queue.cjs");
  const configured = { title: "News", content: "Configured", silentMode: true };
  const stored = { title: "News", content: "Stored", silentMode: false };
  const sources: [
    string,
    BulkTemplates,
    BulkTemplates,
    typeof configured | null,
  ][] = [
    ["empty list", { News: configured }, [], configured],
    ["duplicate title", { News: configured }, [stored], configured],
    ["empty configuration", {}, [stored], stored],
    ["empty configured list", [], { News: stored }, stored],
    ["configured list", [configured], { News: stored }, configured],
    ["different titles", { Other: configured }, [stored], stored],
    ["missing title", {}, [], null],
  ];
  for (const [name, configTemplates, templates, expected] of sources) {
    await ctx.test(
      "manual announcements use the worker's template and silent mode (" +
        name +
        ")",
      async (t) => {
        const { processBulkStatusUpdate } =
          await import("../../src/services/workers/bulk_status_update.js");
        const dispatch = t.mock.method(queue, "enqueue", async () => {});
        const { post, community, group } = await deletionFixture(
          fixture,
          "template-" + name.replaceAll(" ", "-"),
        );
        const update = await db.BulkStatusUpdate.create({
          name,
          community_id: community.id,
          user_id: user.id,
          templates,
          config: {
            templates: configTemplates,
            groups: [
              {
                id: group.id,
                name: group.name,
                posts: [
                  {
                    ...statusEntry(post),
                    newOfficialStatus: 2,
                    selectedTemplateTitle: "News",
                    uniqueStatusMessage: "Stale custom message",
                  },
                ],
              },
            ],
          },
        });
        const job = { bulkStatusUpdateId: update.id };
        const verify = () =>
          processBulkStatusUpdate({ ...job, verifyMode: true });
        const announce = () =>
          performUpdate(db, [String(update.id), String(user.id)]);
        if (!expected) {
          await assert.rejects(verify(), /Unknown bulk status template/);
          await assert.rejects(announce(), /Missing announcement/);
          assert.equal((await post.reload()).official_status, 0);
          assert.equal(dispatch.mock.callCount(), 0);
          return;
        }
        await verify();
        assert.equal(await announce(), 1);
        await processBulkStatusUpdate(job);
        const story = await db.Point.findOne({
          where: {
            post_id: post.id,
            content_type: db.Point.CONTENT_NEWS_STORY,
          },
          rejectOnEmpty: true,
        });
        const event = await db.AcActivity.findOne({
          where: { point_id: story.id, type: "activity.point.newsStory.new" },
          rejectOnEmpty: true,
        });
        const history = await db.PostStatusChange.findOne({
          where: { post_id: post.id },
          rejectOnEmpty: true,
        });
        assert.equal(history.content, expected.content);
        assert.equal(story.content, history.content);
        assert.equal(event.context?.silentMode === true, expected.silentMode);
      },
    );
  }
  await ctx.test(
    "a manual status retry repairs the missing dispatch even after the old status changed",
    async (t) => {
      const { post, group, community, domain } = await deletionFixture(
        fixture,
        "manual-retry",
      );
      await group.update({ counter_points: 1 });
      await community.update({ counter_points: 1 });
      await domain.update({ counter_points: 1 });
      await post.update({ official_status: 1 });
      const update = await db.BulkStatusUpdate.create({
        name: "Retry",
        user_id: user.id,
        community_id: community.id,
        config: {
          groups: [
            {
              id: group.id,
              name: group.name,
              posts: [
                {
                  ...statusEntry(post),
                  newOfficialStatus: 2,
                  uniqueStatusMessage: "News",
                },
              ],
            },
          ],
        },
      });
      const args = [String(update.id), String(user.id), "1"];
      const run = () => performUpdateForStatus(db, args);
      const fail = t.mock.method(queue, "enqueue", async () => {
        throw new Error("Redis down");
      });
      await assert.rejects(run(), /Redis down/);
      fail.mock.restore();
      assert.equal((await post.reload()).official_status, 2);
      const where = {
        post_id: post.id,
        content_type: db.Point.CONTENT_NEWS_STORY,
      };
      const story = await db.Point.findOne({ where, rejectOnEmpty: true });
      const event = {
        type: "activity.point.newsStory.new",
        point_id: story.id,
      };
      const activity = await db.AcActivity.findOne({
        where: event,
        rejectOnEmpty: true,
      });
      const enqueue = t.mock.method(queue, "enqueue", async () => {});
      assert.equal(await run(), 0);
      assert.equal(await run(), 0);
      assert.equal(enqueue.mock.callCount(), 1);
      assert.deepEqual(enqueue.mock.calls[0].arguments.slice(0, 2), [
        "process-activity",
        { id: activity.id },
      ]);
      assert.equal(await db.AcActivity.count({ where: event }), 1);
      assert.equal(await db.Point.count({ where }), 1);
      for (const row of [group, community, domain])
        assert.equal((await row.reload()).counter_points, 2);
      assert.equal((await post.reload()).counter_points, 1);
      assert.equal((await update.reload()).sent_at, null);
    },
  );
  await ctx.test(
    "recovered announcements stay blocked and cannot notify a subscribed author",
    async (t) => {
      const { recoverBulkDispatches } =
        await import("../../src/services/engine/posts/bulkDispatch.js");
      const { YpQueue, queueOptions } =
        await import("../../src/services/workers/queue.js");
      const url = process.env.YP_TEST_REDIS_URL;
      assert.ok(url);
      const redis = new YpQueue(
        queueOptions({ REDIS_URL: url, MAIN_QUEUE_NAME: randomUUID() }),
      );
      t.after(() => redis.close());
      const { post, group, community, author } = await deletionFixture(
        fixture,
        "manual-resume",
      );
      await author.update({
        email: "subscribed@example.invalid",
        notifications_settings: { my_posts: { method: 2, frequency: 0 } },
      });
      const update = await db.BulkStatusUpdate.create({
        name: "Recover",
        user_id: user.id,
        community_id: community.id,
        templates: [{ title: "Public", content: "Committed" }],
        config: {
          groups: [
            {
              id: group.id,
              name: group.name,
              posts: [
                {
                  ...statusEntry(post),
                  newOfficialStatus: 3,
                  selectedTemplateTitle: "Public",
                },
              ],
            },
          ],
        },
      });
      const args = [String(update.id), String(user.id)];
      const attempts: string[] = [];
      t.mock.method(
        queue,
        "enqueue",
        async (
          name: "process-activity",
          data: { id: number },
          priority: "high",
          options: JobsOptions,
        ) => {
          assert.equal(name, "process-activity");
          assert.ok(options.jobId);
          attempts.push(options.jobId);
          await redis.enqueue(name, data, priority, options);
          if (attempts.length === 1) throw new Error("Lost Redis reply");
        },
      );
      await assert.rejects(performUpdate(db, args), /Lost Redis reply/);
      const activity = await db.AcActivity.findOne({
        where: { post_id: post.id, type: "activity.point.newsStory.new" },
        rejectOnEmpty: true,
      });
      assert.equal(activity.sub_type, "bulkOperation");
      assert.notEqual(activity.context?.silentMode, true);
      assert.equal(activity.object?.pointId, activity.point_id);
      assert.equal(activity.actor?.userId, user.id);
      // The committed story can be moderated before the operator retries.
      const story = await db.Point.findByPk(activity.point_id);
      assert.ok(story);
      await story.update({ status: "blocked" });
      await recoverBulkDispatches();
      await recoverBulkDispatches();
      assert.equal(attempts.length, 2);
      assert.equal(await performUpdate(db, args), 0);
      const identity = {
        post_id: post.id,
        content_type: db.Point.CONTENT_NEWS_STORY,
      };
      assert.equal(await db.Point.count({ where: identity }), 0);
      assert.equal(await db.Point.unscoped().count({ where: identity }), 1);
      assert.equal(
        await db.AcActivity.count({
          where: { post_id: post.id, type: "activity.point.newsStory.new" },
        }),
        1,
      );
      assert.equal(attempts.length, 2);
      assert.equal(attempts[0], attempts[1]);
      const queued = await redis
        .getQueue("process-activity")
        .getJobs(["prioritized", "waiting"]);
      assert.equal(queued.length, 1);
      const { data } = queued[0];
      assert.deepEqual(data, { id: activity.id });
      const { default: worker } =
        await import("../../src/services/workers/activity.js");
      const before = jobs.length;
      await completed((done) => worker.process(data, done));
      await queued[0].remove();
      assert.equal((await activity.getAcActivities()).length, 0);
      assert.equal(jobs.length, before);
      await story.update({ deleted: true });
      assert.equal(await performUpdate(db, args), 0);
      assert.equal(await db.Point.unscoped().count({ where: identity }), 1);
      assert.equal(attempts.length, 2);
      assert.equal((await update.reload()).sent_at, null);
    },
  );
  await ctx.test(
    "manual announcements lock posts by ID across groups before publishing",
    async (t) => {
      t.mock.method(queue, "enqueue", async () => {});
      const { post, group, community, client } = await deletionFixture(
        fixture,
        "manual-locks",
      );
      const target = await db.Group.create({
        name: "Second",
        user_id: user.id,
        access: 0,
        community_id: community.id,
      });
      const second = await db.Post.create({
        ...client,
        user_id: user.id,
        group_id: target.id,
        content_type: 0,
        name: "Second",
        description: "Test",
        status: "published",
      });
      const update = await db.BulkStatusUpdate.create({
        name: "Reverse order",
        community_id: community.id,
        user_id: user.id,
        config: {
          groups: [
            {
              id: target.id,
              name: target.name,
              posts: [
                {
                  ...statusEntry(second),
                  newOfficialStatus: 2,
                  uniqueStatusMessage: "Second",
                },
              ],
            },
            {
              id: group.id,
              name: group.name,
              posts: [
                {
                  ...statusEntry(post),
                  newOfficialStatus: 1,
                  uniqueStatusMessage: "First",
                },
              ],
            },
          ],
        },
      });
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(post.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        async () =>
          assert.equal(
            await performUpdate(db, [String(update.id), String(user.id)]),
            2,
          ),
        async (transaction) => {
          // While the lower ID is blocked no higher post may be locked.
          const rows = await db.Post.findAll({
            where: { id: second.id },
            attributes: ["id"],
            lock: transaction.LOCK.UPDATE,
            skipLocked: true,
            transaction,
          });
          assert.equal(rows.length, 1);
        },
      );
      assert.equal((await post.reload()).official_status, 1);
      assert.equal((await second.reload()).official_status, 2);
      assert.equal((await group.reload()).counter_points, 1);
      assert.equal((await target.reload()).counter_points, 1);
      assert.equal((await community.reload()).counter_points, 2);
    },
  );
  await ctx.test(
    "manual bulk updates roll back across posts, preserve templates on refresh and publish only once",
    async (t) => {
      t.mock.method(
        queue,
        "enqueue",
        async (
          name: string,
          data: unknown,
          priority?: string,
          options?: unknown,
        ) => {
          jobs.push({ name, data, priority, options });
        },
      );
      const { community, group, post, client, activity } =
        await deletionFixture(fixture, "manual-update");
      const foreign = await deletionFixture(fixture, "manual-other");
      await post.update({ official_status: 1 });
      const createPost = (name: string) =>
        db.Post.create({
          ...client,
          user_id: user.id,
          group_id: group.id,
          content_type: 0,
          name,
          description: "Test",
          status: "published",
          official_status: 3,
        });
      const second = await createPost("Second");
      const extra = await createPost("Extra");
      const added = await createPost("New");
      const entry = {
        ...statusEntry(post),
        newOfficialStatus: 2,
        selectedTemplateTitle: "Update",
      };
      const update = await db.BulkStatusUpdate.create({
        name: "Manual",
        community_id: community.id,
        user_id: user.id,
        templates: [{ title: "Update", silentMode: true, content: "news" }],
        config: {
          emailHeader: "retain",
          groups: [
            {
              id: group.id,
              name: group.name,
              posts: [
                entry,
                { ...entry, id: foreign.post.id },
                { ...entry, id: second.id },
                {
                  ...entry,
                  id: extra.id,
                  selectedTemplateTitle: null,
                  uniqueStatusMessage: "Note",
                },
              ],
            },
          ],
        },
      });
      const args = [String(update.id), String(user.id)];
      const before = jobs.length;
      const pending = await db.GeneralDataStore.count();
      const activities = await db.AcActivity.count();
      await assert.rejects(performUpdate(db, args), /outside configured group/);
      assert.equal(await db.GeneralDataStore.count(), pending);
      assert.equal(await db.AcActivity.count(), activities);
      assert.equal((await post.reload()).official_status, 1);
      const stories = () =>
        db.Point.findAll({
          where: {
            group_id: group.id,
            content_type: db.Point.CONTENT_NEWS_STORY,
          },
          order: [["id", "ASC"]],
        });
      assert.equal((await stories()).length, 0);
      assert.equal(jobs.length, before);
      await mergeLatestPostsToUpdate(db, args);
      await update.reload();
      assert.equal(update.config?.emailHeader, "retain");
      const refreshed = update.config?.groups[0].posts;
      assert.deepEqual(
        refreshed?.map((p) => p.id),
        [post.id, second.id, extra.id, added.id],
      );
      assert.equal(refreshed?.[0].selectedTemplateTitle, "Update");
      assert.equal(refreshed?.[3].newOfficialStatus, null);
      await assert.rejects(
        performUpdateForGroup(db, [...args, String(foreign.group.id)]),
        /Group not found/,
      );
      assert.equal(
        await performUpdateForStatus(db, [...args, "1,4", String(extra.id)]),
        2,
      );
      assert.equal((await second.reload()).official_status, 3);
      assert.equal(
        await performUpdateForGroup(db, [...args, String(group.id)]),
        1,
      );
      assert.equal(await performUpdate(db, args), 0);
      assert.equal((await group.reload()).counter_points, 3);
      assert.equal((await community.reload()).counter_points, 3);
      const published = await stories();
      assert.deepEqual(
        published.map((story) => story.content),
        ["news", "Note", "news"],
      );
      assert.equal(
        await db.PointRevision.count({
          where: { point_id: published.map((p) => p.id) },
        }),
        3,
      );
      assert.equal((await second.reload()).official_status, 2);
      assert.equal((await added.reload()).official_status, 3);
      assert.equal((await update.reload()).sent_at, null);
      assert.equal(jobs.length - before, 3);
      assert.ok(
        jobs.slice(before).every((job) => !job.name.includes("notification")),
      );
      const dispatch = {
        bulk_status_update_id: update.id,
        activity_id: activity.id,
      };
      await db.BulkStatusDispatch.create(dispatch);
      try {
        await assert.rejects(
          mergeLatestPostsToUpdate(db, args),
          /already applied/,
        );
      } finally {
        await db.BulkStatusDispatch.destroy({ where: dispatch });
      }
      await update.update({ sent_at: new Date() });
      await assert.rejects(
        mergeLatestPostsToUpdate(db, args),
        /already applied/,
      );
    },
  );
}
