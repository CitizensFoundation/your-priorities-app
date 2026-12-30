import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
import type {
  AnonymizationJob,
  JobPayloads,
  ModerationJob,
} from "../../src/services/workers/jobTypes.js";
import { completed } from "../../src/utils/callback.js";

export async function checkModeration({
  ctx,
  db,
  domain,
  user,
  request,
  jobs,
  group: elsewhere,
}: HttpFixture) {
  const { performManyModerationActions } =
    await import("../../src/services/engine/moderation/process_moderation_items.js");
  const client = { ip_address: "127.0.0.1", user_agent: "moderation" };
  const community = await db.Community.create({
    ...client,
    name: "Moderate",
    hostname: "moderate",
    domain_id: domain.id,
    user_id: user.id,
    access: 0,
  });
  const group = await db.Group.create({
    name: "Review",
    community_id: community.id,
    user_id: user.id,
    access: 0,
  });
  await group.addGroupAdmin(user);
  await community.addCommunityAdmin(user);
  const owner = await db.User.create({
    name: "Poster",
    email: "poster@example.invalid",
    status: "active",
  });
  const common = {
    ...client,
    group_id: group.id,
    user_id: owner.id,
    content_type: 0,
    status: "published",
  };
  const post = await db.Post.create({
    ...common,
    name: "For review",
    description: "Description",
    counter_flags: 2,
    data: {
      moderation: {
        toxicityScore: 0.65,
        lastReportedBy: [
          {
            source: "user",
            date: new Date(),
            userEmail: "flag@example.invalid",
            userId: user.id,
          },
        ],
      },
    },
  });
  const queued = await db.Post.create({
    ...common,
    name: "Queued",
    description: "Pending",
    status: "in_moderation_queue",
  });
  const point = await db.Point.create({
    ...common,
    user_id: user.id,
    post_id: post.id,
    content: "Unrevised",
    value: 1,
    counter_flags: 1,
  });
  const other = await db.Post.create({
    ...common,
    group_id: elsewhere.id,
    name: "Outside",
    description: "Another group",
    counter_flags: 4,
  });
  const outside = await db.Point.create({
    ...common,
    group_id: elsewhere.id,
    content: "Outside",
    value: -1,
    post_id: other.id,
  });
  const base = "/groups/" + group.id;
  const one = (id: number, type: string, action: string) =>
    request(
      `${base}/${id}/${type}/${action}/process_one_moderation_item`,
      "DELETE",
    );
  await ctx.test(
    "flagged count and list agree for pending posts, reports and points with no revisions",
    async () => {
      for (const path of [base, "/communities/" + community.id]) {
        assert.equal(
          (await request(path + "/flagged_content", "GET", undefined, false))
            .status,
          401,
        );
        const count = await request(path + "/flagged_content_count");
        assert.deepEqual(await count.json(), { count: 3 });
        const response = await request(path + "/flagged_content");
        assert.equal(response.status, 200);
        const items = (await response.json()) as YpModerationItem[];
        assert.equal(items.length, 3);
        assert.partialDeepStrictEqual(items[0], {
          type: "post",
          id: queued.id,
        });
        assert.partialDeepStrictEqual(items[1], {
          id: post.id,
          toxicityScore: "65%",
          user_email: "poster@example.invalid",
          lastReportedByEmail: "flag@example.invalid",
        });
        assert.partialDeepStrictEqual(items[2], {
          id: point.id,
          pointTextContent: "Unrevised",
        });
      }
    },
  );
  await ctx.test(
    "single moderation and admin comments reject items from another group",
    async () => {
      assert.equal((await one(other.id, "post", "delete")).status, 404);
      assert.equal((await one(post.id, "post", "invented")).status, 400);
      assert.equal(
        (
          await request(base + "/" + outside.id + "/adminComment", "PUT", {
            content: "Outside",
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await request(base + "/" + point.id + "/adminComment", "PUT", {
            content: "Note",
          })
        ).status,
        200,
      );
      assert.equal(
        (await point.reload()).public_data?.admin_comment?.text,
        "Note",
      );
      assert.equal((await one(queued.id, "post", "approve")).status, 200);
      assert.equal((await queued.reload()).status, "published");
      assert.equal((await one(point.id, "point", "clearFlags")).status, 200);
      assert.equal((await point.reload()).counter_flags, 0);
      assert.equal((await other.reload()).deleted, false);
    },
  );
  await ctx.test(
    "bulk moderation locks only allowed posts and their points and deduplicates selections",
    async () => {
      const payload = {
        items: [
          { id: post.id, modelType: "post" },
          { id: point.id, modelType: "point" },
          { id: other.id, modelType: "post" },
          { id: outside.id, modelType: "point" },
        ],
      };
      const response = await request(
        base + "/block/process_many_moderation_item",
        "DELETE",
        payload,
      );
      assert.equal(response.status, 200);
      assert.equal(jobs.at(-1)?.name, "process-moderation");
      const job = jobs.at(-1)?.data as ModerationJob;
      const before = jobs.length;
      assert.equal(await performManyModerationActions(job), 2);
      assert.equal(jobs.length, before + 2);
      assert.equal(await db.Post.findByPk(post.id), null);
      assert.equal(await db.Point.findByPk(point.id), null);
      assert.equal(
        (await db.Post.unscoped().findByPk(post.id))?.status,
        "blocked",
      );
      assert.equal(
        (await db.Point.unscoped().findByPk(point.id))?.status,
        "blocked",
      );
      for (const row of [other, outside])
        assert.equal((await row.reload()).status, "published");
      await assert.rejects(
        performManyModerationActions({ ...job, userId: user.id }),
        /exactly one/,
      );
      await assert.rejects(
        performManyModerationActions({
          ...job,
          groupId: undefined,
          userId: owner.id,
        }),
        /Invalid user/,
      );
    },
  );
  await ctx.test(
    "first approval notifies subscribers once regardless of when the creation jobs run",
    async (t) => {
      const { default: delayed } =
        await import("../../src/services/workers/delayed_jobs.js");
      const { default: activity } =
        await import("../../src/services/workers/activity.js");
      const { moderate } =
        await import("../../src/services/engine/moderation/process_moderation_items.js");
      const pending = await db.Group.create({
        name: "Pending",
        user_id: user.id,
        community_id: community.id,
        access: 0,
        configuration: { allPostsBlockedByDefault: true },
      });
      const subscriber = await db.User.create({
        name: "Following",
        email: "approval@example.invalid",
        status: "active",
        notifications_settings: { all_group: { method: 2, frequency: 0 } },
      });
      await pending.addGroupUser(subscriber);
      await pending.addGroupUser(user);
      const scope = { key: "groupId", id: pending.id } as const;
      await t.test(
        "an explicit block before first approval prevents a delayed creation from announcing the post",
        async () => {
          const before = jobs.length;
          const submit = await request("/posts/" + pending.id, "POST", {
            name: "Reviewed before creation runs",
            description: "Awaiting review",
            categoryId: "",
          });
          assert.equal(submit.status, 200);
          const { id } = (await submit.json()) as { id: number };
          const original = jobs
            .slice(before)
            .find((job) => job.name === "delayed-job");
          assert.ok(original);
          const selection = [{ modelType: "post" as const, id }];
          await moderate(scope, "block", selection, false);
          await moderate(scope, "approve", selection, false);
          assert.ok(await db.Post.findByPk(id));
          await completed((done) =>
            delayed.process(JSON.parse(JSON.stringify(original.data)), done),
          );
          const event = await db.AcActivity.findOne({
            where: { post_id: id, type: "activity.post.new" },
            rejectOnEmpty: true,
          });
          for (const postApproval of [false, true])
            await completed((done) =>
              activity.process({ id: event.id, postApproval }, done),
            );
          assert.equal(await event.countAcActivities({ scope: false }), 0);
          assert.equal(
            jobs
              .slice(before)
              .some((job) => job.name === "process-notification-delivery"),
            false,
          );
        },
      );
      for (const first of ["approval", "creation"]) {
        await t.test(
          "anonymization survives a delayed " +
            first +
            " activity winning the race",
          async () => {
            const { default: anonymize } =
              await import("../../src/services/workers/anonymizations.js");
            const row = await db.Post.create({
              ...common,
              name: "Anonymize before announcement",
              description: "",
              group_id: pending.id,
              status: "blocked",
              data: { submittedBlocked: true },
            });
            const selection = [{ modelType: "post" as const, id: row.id }];
            const before = jobs.length;
            await moderate(scope, "approve", selection, false);
            await moderate(scope, "anonymize", selection, false);
            const queued = jobs.slice(before);
            const approval = queued.find((job) => job.name === "delayed-job");
            const cleanup = queued.find(
              (job) => job.name === "process-anonymization",
            );
            assert.ok(approval && cleanup);
            await completed((done) =>
              anonymize.process(JSON.parse(JSON.stringify(cleanup.data)), done),
            );
            const current = await row.reload();
            assert.ok(current.user_id && current.user_id !== owner.id);
            const type = "activity.post.new";
            const original = {
              type: "create-priority-activity",
              workData: {
                type,
                userId: owner.id,
                postId: row.id,
                groupId: pending.id,
                actor: { userId: owner.id, name: owner.name },
                access: db.AcActivity.ACCESS_PUBLIC,
              },
            };
            const work = [approval.data, original];
            if (first === "creation") work.reverse();
            for (const job of work)
              await completed((done) =>
                delayed.process(JSON.parse(JSON.stringify(job)), done),
              );
            const events = await db.AcActivity.findAll({
              where: { post_id: row.id, type },
            });
            assert.equal(events.length, 1);
            assert.equal(events[0].user_id, current.user_id);
            assert.deepEqual(events[0].actor, { userId: current.user_id });
          },
        );
      }
      for (const stage of [
        "processed",
        "inserted",
        "queued",
        "already published",
      ] as const) {
        await t.test(stage, async () => {
          const published = stage === "already published";
          const queued = stage === "queued" || published;
          await pending.update({
            configuration: { allPostsBlockedByDefault: !published },
          });
          let cursor = jobs.length;
          const submit = await request("/posts/" + pending.id, "POST", {
            name: "New idea " + stage,
            description: "Awaiting review",
            categoryId: "",
          });
          assert.equal(submit.status, 200);
          const { id } = (await submit.json()) as { id: number };
          const selection = [{ modelType: "post" as const, id }];
          const where = { post_id: id, type: "activity.post.new" };
          const activities: JobPayloads["process-activity"][] = [];
          const insert = async () => {
            const work: JobPayloads["delayed-job"][] = [];
            const collect = () => {
              for (; cursor < jobs.length; cursor++) {
                const { name, data } = jobs[cursor];
                if (name === "delayed-job")
                  work.push(JSON.parse(JSON.stringify(data)));
                if (name === "process-activity")
                  activities.push(JSON.parse(JSON.stringify(data)));
              }
            };
            collect();
            await Promise.all(
              work.map((job) =>
                completed((done) => delayed.process(job, done)),
              ),
            );
            collect();
          };
          const notify = () =>
            Promise.all(
              activities
                .splice(0)
                .map((job) => completed((done) => activity.process(job, done))),
            );
          if (!queued) await insert();
          if (stage === "processed") await notify();
          const notifications = () =>
            db.AcNotification.findAll({
              where: { user_id: subscriber.id, type: "notification.post.new" },
              include: [
                {
                  model: db.AcActivity,
                  as: "AcActivities",
                  required: true,
                  where,
                },
              ],
            });
          assert.equal((await notifications()).length, 0);
          // Old submissions used the group configuration. New ones survive
          // disabling pre-moderation while the post is awaiting approval.
          if (stage === "inserted")
            await db.Post.unscoped().update({ data: {} }, { where: { id } });
          else
            await pending.update({
              configuration: { allPostsBlockedByDefault: false },
            });
          const approve = () =>
            moderate(scope, "approve", selection, stage === "inserted");
          await Promise.all([approve(), approve()]);
          if (published) {
            // A bulk approval must preserve the ordinary creation job too.
            assert.equal(await moderate(scope, "approve", selection, true), 1);
            assert.equal((await db.Post.findByPk(id))?.status_changed_at, null);
          }
          await insert();
          if (!queued)
            assert.equal(
              activities.filter((job) => job.postApproval).length,
              1,
            );
          await notify();
          assert.equal(await db.AcActivity.count({ where }), 1);
          const rows = await notifications();
          assert.equal(rows.length, 1);
          assert.equal(rows[0].from_notification_setting, "all_group");
          assert.equal(
            jobs.filter(
              (job) =>
                job.name === "process-notification-delivery" &&
                (job.data as { id: number }).id === rows[0].id,
            ).length,
            1,
          );
          const before = jobs.length;
          await moderate(scope, "block", selection, false);
          await approve();
          assert.deepEqual(
            jobs.slice(before).map((job) => job.name),
            ["process-similarities", "process-similarities"],
          );
        });
      }
      await t.test(
        "rolling back approval leaves no notification job and retry is safe",
        async () => {
          const row = await db.Post.create({
            ...common,
            group_id: pending.id,
            name: "Try again",
            description: "",
            status: "blocked",
            data: { submittedBlocked: true },
          });
          const approve = () =>
            moderate(
              scope,
              "approve",
              [{ id: row.id, modelType: "post" }],
              false,
            );
          const start = jobs.length;
          const hook = "failApproval";
          db.Post.addHook("beforeBulkUpdate", hook, () => {
            throw new Error("approval failed");
          });
          try {
            await assert.rejects(approve(), /approval failed/);
          } finally {
            db.Post.removeHook("beforeBulkUpdate", hook);
          }
          assert.equal(jobs.length, start);
          assert.equal(
            (await db.Post.unscoped().findByPk(row.id))?.status,
            "blocked",
          );
          await approve();
          assert.partialDeepStrictEqual(jobs[start], {
            name: "delayed-job",
            data: {
              type: "create-priority-activity",
              workData: {
                type: "activity.post.new",
                postId: row.id,
                userId: owner.id,
              },
            },
          });
        },
      );
      await t.test(
        "approving surveys or previously moderated submissions does not announce them",
        async () => {
          await pending.update({
            configuration: { allPostsBlockedByDefault: false },
          });
          const fields = {
            ...common,
            group_id: pending.id,
            name: "Private",
            description: "",
            status: "blocked",
          };
          const hidden = await db.Post.bulkCreate([
            fields,
            {
              ...fields,
              content_type: db.Post.CONTENT_SURVEY,
              data: { submittedBlocked: true },
            },
            {
              ...fields,
              status_changed_at: new Date(),
              data: { submittedBlocked: true },
            },
          ]);
          const before = jobs.length;
          await moderate(
            scope,
            "approve",
            hidden.map(({ id }) => ({ id, modelType: "post" })),
            true,
          );
          assert.deepEqual(
            jobs.slice(before).map((job) => job.name),
            hidden.map(() => "process-similarities"),
          );
        },
      );
    },
  );
  await ctx.test(
    "single-post moderation anonymizes only the original author's activities on that post",
    async () => {
      const { default: worker } =
        await import("../../src/services/workers/anonymizations.js");
      const activity = (
        post_id: number,
        user_id: number,
        type: string,
        point_id?: number,
      ) =>
        db.AcActivity.create({
          type,
          post_id,
          point_id,
          user_id,
          status: "active",
          access: 0,
          actor: { userId: user_id, name: "Original name" },
        });
      const own = await activity(post.id, owner.id, "activity.post.new");
      const comment = await activity(
        post.id,
        user.id,
        "activity.point.new",
        point.id,
      );
      const vote = await activity(
        post.id,
        user.id,
        "activity.post.endorsement.new",
      );
      const unrelated = await activity(other.id, owner.id, "activity.post.new");
      const revision = (post_id: number, user_id: number) =>
        db.PostRevision.create({
          post_id,
          user_id,
          name: "Original",
          description: "Previous content",
        });
      const original = await revision(post.id, owner.id);
      const contributor = await revision(post.id, user.id);
      const elsewhere = await revision(other.id, owner.id);
      const before = jobs.length;
      assert.equal((await one(post.id, "post", "anonymize")).status, 200);
      assert.partialDeepStrictEqual(jobs[before], {
        name: "process-anonymization",
        data: {
          type: "anonymize-post-activities",
          postId: post.id,
          userId: owner.id,
        },
      });
      const updated = await db.Post.unscoped().findByPk(post.id, {
        rejectOnEmpty: true,
      });
      assert.notEqual(updated.user_id, owner.id);
      const job = jobs[before].data as AnonymizationJob;
      await completed((done) => worker.process(job, done));
      assert.equal((await own.reload()).user_id, updated.user_id);
      assert.deepEqual(own.actor, { userId: updated.user_id });
      assert.equal((await original.reload()).user_id, updated.user_id);
      assert.equal((await contributor.reload()).user_id, user.id);
      assert.equal((await elsewhere.reload()).user_id, owner.id);
      for (const row of [comment, vote, unrelated]) {
        const { user_id, actor } = row;
        await row.reload();
        assert.equal(row.user_id, user_id);
        assert.deepEqual(row.actor, actor);
      }
      await assert.rejects(
        completed((done) =>
          worker.process({ ...job, userId: undefined }, done),
        ),
        /Invalid userId/,
      );
    },
  );
}
