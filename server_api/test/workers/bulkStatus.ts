import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { completed } from "../../src/utils/callback.js";
import { renderEmail } from "../../src/services/engine/notifications/emails_utils.js";
import { statusEntry } from "../../src/models/bulk_status_update.js";
import { deletionFixture } from "./deletion.js";
import { overlap } from "./overlap.js";
import type { WorkerFixture } from "./index.js";
import type { BulkConfig } from "../../src/models/documents.js";
import type { EmailJob } from "../../src/services/workers/jobTypes.js";

export async function checkBulkStatus(fixture: WorkerFixture) {
  const { ctx, db, domain, community, user, jobs } = fixture;
  const { default: bulk } =
    await import("../../src/services/workers/bulk_status_update.js");
  const { default: delivery } =
    await import("../../src/services/workers/notification_delivery.js");
  const { default: activity } =
    await import("../../src/services/workers/activity.js");
  for (const waitingFor of ["discussion", "folder"]) {
    await ctx.test(
      "bulk moves and notifications use a domain changed while waiting for the " +
        waitingFor,
      async (t) => {
        const { moveCommunityToDomain } =
          await import("../../src/scripts/moveCommunityToDomain.js");
        const { default: queue } =
          await import("../../src/services/workers/queue.cjs");
        t.mock.method(queue, "enqueue", async () => {});
        const source = await deletionFixture(
          fixture,
          "bulk-domain-" + waitingFor,
        );
        const { group, post, point, community } = source;
        const folder =
          waitingFor === "folder"
            ? await db.Group.create({
                name: "Container",
                is_group_folder: true,
                community_id: community.id,
                access: 0,
              })
            : undefined;
        const destination = await db.Group.create({
          name: "Destination",
          in_group_folder_id: folder?.id,
          community_id: community.id,
          access: 0,
        });
        const update = await db.BulkStatusUpdate.create({
          name: "Change and move",
          community_id: community.id,
          user_id: user.id,
          config: {
            groups: [
              {
                id: group.id,
                name: group.name,
                posts: [
                  {
                    ...statusEntry(post),
                    newOfficialStatus: 2,
                    moveToGroupId: destination.id,
                  },
                ],
              },
            ],
          },
        });
        await overlap(
          db,
          (transaction) =>
            folder
              ? db.Group.findByPk(folder.id, {
                  transaction,
                  lock: transaction.LOCK.NO_KEY_UPDATE,
                })
              : db.Post.findByPk(post.id, {
                  transaction,
                  lock: transaction.LOCK.UPDATE,
                }),
          () =>
            completed((done) =>
              bulk.process({ bulkStatusUpdateId: update.id }, done),
            ),
          async (transaction) => {
            if (!folder)
              return moveCommunityToDomain(db, [
                String(community.id),
                String(domain.id),
              ]);
            // A recount holding this folder must still be able to lock the community.
            const parent = await db.Community.findByPk(community.id, {
              transaction,
              lock: transaction.LOCK.NO_KEY_UPDATE,
              skipLocked: true,
            });
            assert.ok(parent);
            await parent.update({ domain_id: domain.id }, { transaction });
          },
        );
        assert.equal((await community.reload()).domain_id, domain.id);
        for (const row of [point, source.activity]) {
          assert.equal((await row.reload()).group_id, destination.id);
          assert.equal(row.domain_id, domain.id);
        }
        const status = await db.AcActivity.findOne({
          where: { post_id: post.id, type: "activity.post.status.change" },
          rejectOnEmpty: true,
        });
        const summary = await db.AcActivity.findOne({
          where: {
            user_id: source.author.id,
            type: "activity.bulk.status.update",
          },
          rejectOnEmpty: true,
        });
        for (const event of [status, summary]) {
          assert.equal(event.domain_id, domain.id);
          assert.partialDeepStrictEqual(event.object, { domainId: domain.id });
        }
      },
    );
  }
  await ctx.test(
    "applying an already matching status closes the plan without dispatch and retries leave later edits alone",
    async (t) => {
      const { default: queue } =
        await import("../../src/services/workers/queue.cjs");
      const enqueue = t.mock.method(queue, "enqueue", async () => {});
      const { community, group, post } = await deletionFixture(
        fixture,
        "bulk-noop",
      );
      await post.update({ official_status: 0 });
      const update = await db.BulkStatusUpdate.create({
        name: "Already matched",
        community_id: community.id,
        user_id: user.id,
        config: {
          groups: [
            {
              id: group.id,
              name: group.name,
              posts: [{ ...statusEntry(post), newOfficialStatus: 0 }],
            },
          ],
        },
      });
      const run = (verifyMode = false) =>
        completed((done) =>
          bulk.process({ bulkStatusUpdateId: update.id, verifyMode }, done),
        );
      await run(true);
      assert.equal((await update.reload()).sent_at, null);
      await run();
      const applied = (await update.reload()).sent_at;
      assert.ok(applied);
      await post.update({ official_status: 2 });
      await run();
      assert.equal((await post.reload()).official_status, 2);
      assert.deepEqual((await update.reload()).sent_at, applied);
      assert.equal(
        await db.PostStatusChange.count({ where: { post_id: post.id } }),
        0,
      );
      assert.equal(
        await db.BulkStatusDispatch.count({
          where: { bulk_status_update_id: update.id },
        }),
        0,
      );
      assert.equal(enqueue.mock.callCount(), 0);
    },
  );
  await ctx.test(
    "a sibling move locks the community before repairing conflicting reply totals",
    async (t) => {
      const { group, community, domain, post, point } = await deletionFixture(
        fixture,
        "bulk-repair",
      );
      const destination = await db.Group.create({
        community_id: community.id,
        name: "Destination",
        access: 0,
      });
      // The reply disagrees with its published parent and counts for neither group.
      await point.update({ group_id: destination.id });
      const totals = { counter_posts: 1, counter_points: 0, counter_users: 8 };
      await group.update(totals);
      await community.update(totals);
      await domain.update(totals);
      const update = await db.BulkStatusUpdate.create({
        name: "Repair during move",
        community_id: community.id,
        user_id: user.id,
        config: {
          groups: [
            {
              id: group.id,
              name: group.name,
              posts: [{ ...statusEntry(post), moveToGroupId: destination.id }],
            },
          ],
        },
      });
      // A second SHARE holder must stop the move before any writes. Otherwise
      // two moves could each wait on the other when upgrading to a write lock.
      const hook = "checkRepairMove";
      let writes = 0;
      db.Post.addHook("beforeUpdate", hook, () => {
        writes++;
      });
      t.after(() => {
        db.Post.removeHook("beforeUpdate", hook);
      });
      await overlap(
        db,
        (transaction) =>
          db.Community.findByPk(community.id, {
            transaction,
            lock: transaction.LOCK.SHARE,
          }),
        () =>
          completed((done) =>
            bulk.process({ bulkStatusUpdateId: update.id }, done),
          ),
        async () => {
          assert.equal(writes, 0);
        },
      );
      assert.equal(writes, 1);
      assert.equal((await post.reload()).group_id, destination.id);
      assert.equal((await point.reload()).group_id, destination.id);
      assert.equal((await group.reload()).counter_points, 0);
      for (const row of [destination, community, domain]) {
        await row.reload();
        assert.equal(row.counter_posts, 1, row.name);
        assert.equal(row.counter_points, 1, row.name);
      }
      assert.equal(community.counter_users, 8);
      assert.equal(domain.counter_users, 8);
    },
  );
  await ctx.test(
    "bulk recounts keep standalone group news and replies on both sides of a move",
    async () => {
      const { group, post, community, client } = await deletionFixture(
        fixture,
        "move-standalone",
      );
      const destination = await db.Group.create({
        community_id: community.id,
        name: "New home",
        access: 0,
      });
      for (const group_id of [group.id, destination.id]) {
        const data = {
          ...client,
          user_id: user.id,
          group_id,
          value: 0,
          status: "published",
        };
        const story = await db.Point.create({
          ...data,
          content: "Standalone news",
          content_type: db.Point.CONTENT_NEWS_STORY,
        });
        await db.Point.create({
          ...data,
          content: "Comment",
          parent_point_id: story.id,
          content_type: db.Point.CONTENT_COMMENT,
        });
        await db.Point.create({
          ...data,
          content: "Hidden",
          status: "blocked",
        });
        await db.Point.create({ ...data, content: "Deleted", deleted: true });
        const hidden = await db.Post.create({
          ...client,
          name: "Hidden parent",
          description: "",
          status: "blocked",
          user_id: user.id,
          group_id,
          content_type: db.Post.CONTENT_IDEA,
        });
        await db.Point.create({
          ...data,
          post_id: hidden.id,
          content: "Hidden by parent",
        });
      }
      const { refreshCommunity } =
        await import("../../src/utils/contentCounters.js");
      await db.sequelize.transaction((transaction) =>
        refreshCommunity(community.id, transaction),
      );
      assert.equal((await community.reload()).counter_points, 5);
      const update = await db.BulkStatusUpdate.create({
        name: "Preserve group news",
        community_id: community.id,
        user_id: user.id,
        config: {
          groups: [
            {
              id: group.id,
              name: group.name,
              posts: [{ ...statusEntry(post), moveToGroupId: destination.id }],
            },
          ],
        },
      });
      await completed((done) =>
        bulk.process({ bulkStatusUpdateId: update.id }, done),
      );
      assert.equal((await group.reload()).counter_points, 2);
      assert.equal((await destination.reload()).counter_points, 3);
      assert.equal((await community.reload()).counter_points, 5);
    },
  );
  await ctx.test(
    "a move-only batch refreshes both groups and their ancestors without sending an empty summary",
    async (t) => {
      const { default: queue } =
        await import("../../src/services/workers/queue.cjs");
      const enqueue = t.mock.method(queue, "enqueue", async () => {});
      const { group, community, post, point } = await deletionFixture(
        fixture,
        "bulk-move",
      );
      const blocked = await db.Point.create({
        user_id: user.id,
        post_id: post.id,
        group_id: group.id,
        content: "Hidden reply",
        value: -1,
        status: "blocked",
        ip_address: "127.0.0.1",
        user_agent: "bulk",
      });
      const category = await db.Category.create({
        group_id: group.id,
        name: "Source only",
        description: "Category",
      });
      await post.update({ category_id: category.id });
      const base = { community_id: community.id, access: 0, counter_users: 6 };
      const totals = { counter_posts: 1, counter_points: 1 };
      const root = await db.Group.create({
        ...base,
        // A shared ancestor must be refreshed even when its net change is zero.
        counter_posts: 9,
        counter_points: 9,
        name: "Root",
        is_group_folder: true,
      });
      const folder = {
        ...base,
        is_group_folder: true,
        in_group_folder_id: root.id,
      };
      const sourceFolder = await db.Group.create({
        ...folder,
        ...totals,
        name: "Source folder",
      });
      const destinationFolder = await db.Group.create({
        ...folder,
        name: "Destination folder",
      });
      await group.update({
        ...totals,
        in_group_folder_id: sourceFolder.id,
        counter_users: 7,
      });
      const destination = await db.Group.create({
        ...base,
        name: "Destination",
        in_group_folder_id: destinationFolder.id,
        counter_users: 8,
      });
      const update = await db.BulkStatusUpdate.create({
        name: "Just move",
        community_id: community.id,
        user_id: user.id,
        config: {
          groups: [
            {
              id: group.id,
              name: group.name,
              posts: [{ ...statusEntry(post), moveToGroupId: destination.id }],
            },
          ],
        },
      });
      const run = (verifyMode = false) =>
        completed((done) =>
          bulk.process({ bulkStatusUpdateId: update.id, verifyMode }, done),
        );
      await run(true);
      assert.equal((await root.reload()).counter_posts, 9);
      assert.equal((await update.reload()).sent_at, null);
      // A concurrent removal holding a point must be able to finish its
      // group recount before the move takes the group locks.
      await overlap(
        db,
        (transaction) =>
          db.Point.unscoped().findByPk(blocked.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        run,
        async (transaction) => {
          await db.sequelize.query("SET LOCAL lock_timeout = '750ms'", {
            transaction,
          });
          await db.Group.findByPk(group.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          });
        },
      );
      await run();
      assert.ok((await update.reload()).sent_at);
      assert.equal((await point.reload()).group_id, destination.id);
      const reply = await db.Point.unscoped().findByPk(blocked.id, {
        rejectOnEmpty: true,
      });
      assert.equal(reply.status, "blocked");
      assert.equal(reply.group_id, destination.id);
      assert.equal((await post.reload()).category_id, null);
      for (const row of [
        group,
        sourceFolder,
        destination,
        destinationFolder,
        root,
      ]) {
        await row.reload();
        const expected = row === group || row === sourceFolder ? 0 : 1;
        assert.equal(row.counter_posts, expected, row.name);
        assert.equal(row.counter_points, expected, row.name);
        if (row.is_group_folder) assert.equal(row.counter_users, 6, row.name);
      }
      assert.equal(group.counter_users, 7);
      assert.equal(destination.counter_users, 8);
      assert.equal(enqueue.mock.callCount(), 0);
    },
  );
  const client = { ip_address: "127.0.0.1", user_agent: "bulk" };
  const groups = await db.Group.bulkCreate(
    ["Source", "Destination"].map((name) => ({
      name,
      user_id: user.id,
      community_id: community.id,
      access: 0,
    })),
  );
  const other = await db.Community.create({
    ...client,
    domain_id: domain.id,
    user_id: user.id,
    access: 1,
    name: "Other",
    hostname: "another-community",
  });
  const outside = await db.Group.create({
    name: "Outside",
    user_id: user.id,
    community_id: other.id,
    access: 1,
  });
  const posts = await db.Post.bulkCreate(
    ["First", "Second"].map((name) => ({
      ...client,
      name,
      user_id: user.id,
      description: "Test",
      status: "published",
      group_id: groups[0].id,
      content_type: 0,
    })),
  );
  const subscriber = await db.User.create({
    name: "Voter",
    email: "bulk-voter@example.invalid",
    status: "active",
  });
  await groups[0].update({ counter_posts: posts.length });
  const checkGroupTotals = async (source: number, destination: number) => {
    assert.equal((await groups[0].reload()).counter_posts, source);
    assert.equal((await groups[1].reload()).counter_posts, destination);
  };
  for (const post of posts)
    await db.Endorsement.create({
      ...client,
      user_id: subscriber.id,
      post_id: post.id,
      value: 1,
      status: "active",
    });
  const config: BulkConfig = {
    emailHeader: "Summary",
    groups: [
      {
        id: groups[0].id,
        name: groups[0].name,
        posts: posts.map((post, index) => ({
          id: post.id,
          name: post.name,
          currentOfficialStatus: 0,
          location: null,
          newOfficialStatus: 2,
          selectedTemplateTitle: index ? null : "Updated",
          uniqueStatusMessage: index ? "Custom" : null,
          moveToGroupId: groups[1].id,
        })),
      },
    ],
  };
  const update = await db.BulkStatusUpdate.create({
    name: "Test",
    user_id: user.id,
    community_id: community.id,
    config,
    templates: [{ title: "Updated", content: "Message from template" }],
  });
  const payload = { bulkStatusUpdateId: update.id };
  const perform = () => completed((done) => bulk.process(payload, done));
  const before = jobs.length;
  const unchanged = async () => {
    assert.equal(jobs.length, before);
    assert.equal((await update.reload()).sent_at, null);
    await checkGroupTotals(2, 0);
    for (const post of posts) {
      await post.reload();
      assert.equal(post.group_id, groups[0].id);
      assert.equal(post.official_status, 0);
      assert.equal(
        await db.PostStatusChange.count({ where: { post_id: post.id } }),
        0,
      );
    }
  };
  await ctx.test(
    "legacy deliveries and verify-mode bulk jobs cannot change posts or send emails",
    async () => {
      await completed((done) => delivery.process(payload, done));
      await completed((done) =>
        bulk.process({ ...payload, verifyMode: true }, done),
      );
      await unchanged();
    },
  );
  await ctx.test(
    "a bulk job waiting on a post does not block its current owner's group recount",
    async () => {
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(posts[0].id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () =>
          completed((done) =>
            bulk.process({ ...payload, verifyMode: true }, done),
          ),
        async (transaction) => {
          await db.sequelize.query("SET LOCAL lock_timeout = '750ms'", {
            transaction,
          });
          await db.Group.findByPk(groups[0].id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          });
        },
      );
      await unchanged();
    },
  );
  await ctx.test(
    "verification and application reject a folder destination before any post changes",
    async () => {
      const folder = await db.Group.create({
        name: "Not a destination",
        community_id: community.id,
        access: 0,
        is_group_folder: true,
      });
      const bad = structuredClone(config);
      bad.groups[0].posts[1].moveToGroupId = folder.id;
      await update.update({ config: bad });
      try {
        for (const verifyMode of [true, false]) {
          await assert.rejects(
            completed((done) => bulk.process({ ...payload, verifyMode }, done)),
            /folder/i,
          );
          await unchanged();
        }
      } finally {
        await update.update({ config });
      }
    },
  );
  await ctx.test(
    "a bad second destination rolls back the whole bulk status change",
    async () => {
      const bad = structuredClone(config);
      bad.groups[0].posts[1].moveToGroupId = outside.id;
      await update.update({ config: bad });
      await assert.rejects(perform(), /outside the bulk update community/);
      await unchanged();
      await update.update({ config });
    },
  );
  await ctx.test(
    "an outbox write failure rolls back all moves, status history and activities",
    async (t) => {
      const before = await db.AcActivity.count();
      t.mock.method(db.BulkStatusDispatch, "bulkCreate", async () => {
        throw new Error("outbox write failed");
      });
      await assert.rejects(perform(), /outbox write failed/);
      assert.equal(await db.AcActivity.count(), before);
      await unchanged();
    },
  );
  await ctx.test(
    "repeated bulk jobs move posts once and produce one summary per distinct voter",
    async (t) => {
      const { default: queue } =
        await import("../../src/services/workers/queue.cjs");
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
      await Promise.all([perform(), perform()]);
      assert.ok((await update.reload()).sent_at);
      // Redis has accepted the jobs but the downstream workers have not run.
      await update.update({ deleted: true });
      assert.equal(await db.BulkStatusUpdate.findByPk(update.id), null);
      await checkGroupTotals(0, 2);
      assert.equal(jobs.length, before + 3);
      for (const [index, post] of posts.entries()) {
        await post.reload();
        assert.equal(post.group_id, groups[1].id);
        assert.equal(post.official_status, 2);
        const changes = await db.PostStatusChange.findAll({
          where: { post_id: post.id },
        });
        assert.deepEqual(
          changes.map((item) => item.content),
          [index ? "Custom" : "Message from template"],
        );
      }
      for (const { name, data } of jobs.slice(before)) {
        assert.equal(name, "process-activity");
        assert.ok(
          data &&
            typeof data === "object" &&
            "id" in data &&
            typeof data.id === "number",
        );
        await completed((done) =>
          activity.process({ id: Number(data.id) }, done),
        );
      }
      assert.equal(jobs.length, before + 4);
      const summary = await db.AcNotification.findOne({
        where: {
          type: "notification.bulk.status.update",
          user_id: subscriber.id,
        },
        rejectOnEmpty: true,
      });
      await completed((done) => delivery.process({ id: summary.id }, done));
      // Read the stored BullMQ job back so undefined properties have been
      // stripped, just as they are before the email worker receives it.
      const { YpQueue, queueOptions } =
        await import("../../src/services/workers/queue.js");
      const url = process.env.YP_TEST_REDIS_URL;
      assert.ok(url);
      const redis = new YpQueue(
        queueOptions({ REDIS_URL: url, MAIN_QUEUE_NAME: randomUUID() }),
      );
      t.after(() => redis.close());
      await redis.enqueue(
        "send-one-email",
        jobs.at(-1)?.data as EmailJob,
        "high",
        { jobId: "bulk-mail" },
      );
      const email = await redis.getQueue("send-one-email").getJob("bulk-mail");
      assert.ok(email);
      await email.remove();
      const rendered = await renderEmail(email.data as EmailJob, {});
      for (const part of [rendered.html, rendered.text]) {
        assert.match(String(part), /Summary/);
        assert.ok(
          String(part).includes(
            `/user/${subscriber.id}/status_update/${update.id}`,
          ),
        );
      }
      assert.partialDeepStrictEqual(jobs.at(-1), {
        name: "send-one-email",
        data: {
          template: "bulk_status_update",
          emailHeader: "Summary",
          emailFooter: "",
          user: { id: subscriber.id },
          bulkStatusUpdateId: update.id,
        },
      });
    },
  );
  await ctx.test(
    "bulk retries resume from the first rejected activity without repeating changes",
    async (t) => {
      const { default: queue } =
        await import("../../src/services/workers/queue.cjs");
      const retry = await db.BulkStatusUpdate.create({
        name: "Retry",
        user_id: user.id,
        community_id: community.id,
        config: {
          groups: [
            {
              id: groups[1].id,
              name: groups[1].name,
              posts: config.groups[0].posts.map((entry, i) => ({
                ...entry,
                selectedTemplateTitle: null,
                newOfficialStatus: i ? 0 : null,
                changeStatusTo: "3",
                moveToGroupId: groups[0].id,
              })),
            },
          ],
        },
      });
      const run = (verifyMode = false) =>
        completed((done) =>
          bulk.process({ bulkStatusUpdateId: retry.id, verifyMode }, done),
        );
      const accepted: number[] = [];
      let refused: number | undefined;
      t.mock.method(
        queue,
        "enqueue",
        async (name: string, { id }: { id: number }) => {
          assert.equal(name, "process-activity");
          if (accepted.length === 1 && !refused) {
            refused = id;
            throw new Error("Redis unavailable");
          }
          accepted.push(id);
        },
      );
      await assert.rejects(run(), /Redis unavailable/);
      assert.equal((await retry.reload()).sent_at, null);
      await checkGroupTotals(2, 0);
      const remaining = () =>
        db.BulkStatusDispatch.count({
          where: { bulk_status_update_id: retry.id },
        });
      assert.equal(await remaining(), 2);
      assert.equal(accepted.length, 1);
      assert.equal((await posts[0].reload()).official_status, 3);
      assert.equal((await posts[1].reload()).official_status, 0);
      await run(true);
      await completed((done) =>
        delivery.process({ bulkStatusUpdateId: retry.id }, done),
      );
      assert.equal(accepted.length, 1);
      await Promise.all([run(), run()]);
      await run();
      assert.equal(accepted.length, 3);
      assert.equal(accepted[1], refused);
      assert.equal(new Set(accepted).size, 3);
      assert.ok((await retry.reload()).sent_at);
      assert.equal(await remaining(), 0);
      await checkGroupTotals(2, 0);
      for (const post of posts) {
        assert.equal((await post.reload()).group_id, groups[0].id);
        assert.equal(
          await db.PostStatusChange.count({ where: { post_id: post.id } }),
          2,
        );
      }
    },
  );
}
