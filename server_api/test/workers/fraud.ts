import { checkReports } from "./reports.js";
import assert from "node:assert/strict";
import type { WorkerFixture } from "./index.js";
import { deletionFixture } from "./deletion.js";
import { completed } from "../../src/utils/callback.js";
import type { FraudJob } from "../../src/services/workers/jobTypes.js";
import type {
  Action,
  Collection,
  Method,
} from "../../src/services/engine/moderation/fraud/types.js";

export async function checkFraud(fixture: WorkerFixture) {
  const { ctx, db, user } = fixture;
  const { default: worker } =
    await import("../../src/services/workers/fraud_management.js");
  const { default: queue } =
    await import("../../src/services/workers/queue.cjs");
  const { FraudScannerNotifier } =
    await import("../../src/services/engine/moderation/fraud/FraudScannerNotifier.js");
  const run = (job: FraudJob) => completed((done) => worker.process(job, done));
  const { community, client, group, post, vote, quality, point, author } =
    await deletionFixture(fixture, "fraud");
  const other = await deletionFixture(fixture, "fraud-other");
  async function job(
    type: Action["type"],
    collectionType: Collection,
    idsToDelete: number[] = [],
    selectedMethod: Method = "byIpAddress",
  ): Promise<Action> {
    const action = {
      type,
      collectionType,
      selectedMethod,
      communityId: community.id,
      userId: user.id,
    };
    const { id: jobId } = await db.AcBackgroundJob.createJobAsync(
      {},
      { ...action, idsToDelete },
    );
    return { ...action, jobId };
  }
  const rating = (post_id: number, type_index: number, value: number) =>
    db.Rating.create({
      ...client,
      user_id: author.id,
      post_id,
      type_index,
      value,
    });
  const first = await rating(post.id, 0, 0);
  const outside = await rating(other.post.id, 0, 2);
  const targets = [
    ["posts", post, other.post],
    ["points", point, other.point],
    ["pointQualities", quality, other.quality],
    ["endorsements", vote, other.vote],
    ["ratings", first, outside],
  ] as const;

  await ctx.test(
    "all five fraud scans encode only this community and retain the client dictionaries",
    async () => {
      await post.update({
        data: { ...post.data, privateNote: "must not appear in results" },
      });
      for (const [collection, target] of targets) {
        const scan = await job(
          "get-items",
          collection,
          [],
          "byMissingBrowserFingerprint",
        );
        await run(scan);
        const row = await db.AcBackgroundJob.findByPk(scan.jobId, {
          rejectOnEmpty: true,
        });
        assert.equal(row.progress, 100);
        const data = row.data as YpCompressedFraudManagementData;
        assert.deepEqual(
          data.items.map((item) => item.id),
          [target.id],
          collection,
        );
        assert.deepEqual(data.cPostNames, [post.name]);
        assert.deepEqual(data.cIpAddresses, [client.ip_address]);
        assert.match(data.cBackgroundColors[0], /^#[\da-f]{6}$/i);
        assert.equal(data.items[0].ip_address, 0);
        assert.equal(
          data.items[0].confidenceScoreSort,
          collection === "posts" || collection === "points" ? 50 : 100,
        );
        assert.ok(!JSON.stringify(data).includes("must not appear"));
        await run({ type: "delete-job", jobId: scan.jobId });
        assert.equal(await db.AcBackgroundJob.findByPk(scan.jobId), null);
      }
    },
  );

  await ctx.test(
    "fraud worker rejects cross-community IDs, mismatched jobs and invalid bulk requests",
    async () => {
      const before = await db.GeneralDataStore.count();
      for (const [collection, target, foreign] of targets) {
        const mixed = await job("delete-items", collection, [
          target.id,
          foreign.id,
        ]);
        await assert.rejects(run(mixed), /does not belong/);
        assert.equal((await target.reload()).deleted, false);
        assert.equal((await foreign.reload()).deleted, false);
      }
      const one = await job("delete-one-item", "endorsements", [vote.id]);
      await assert.rejects(run({ ...one, userId: author.id }), /owner/);
      await assert.rejects(run({ ...one, collectionType: "posts" }), /differs/);
      await assert.rejects(
        run(
          await job(
            "delete-items",
            "posts",
            [post.id],
            "byMissingBrowserFingerprint",
          ),
        ),
        /bulk_delete/,
      );
      await assert.rejects(
        run({ ...one, type: "get-items", selectedMethod: "invalid" }),
        /Invalid fraud/,
      );
      assert.equal(await db.GeneralDataStore.count(), before);
    },
  );

  await ctx.test(
    "fraud summaries deduplicate high scores and send once on change",
    async (t) => {
      const mailed: unknown[] = [];
      t.mock.method(queue, "enqueue", async (name: string, data: unknown) => {
        assert.equal(name, "send-one-email");
        mailed.push(data);
      });
      await community.update({
        configuration: {
          ...community.configuration,
          enableFraudDetection: true,
        },
      });
      await community.addCommunityAdmin(user);
      const notifier = new FraudScannerNotifier();
      const initial = await db.AcBackgroundJob.count();
      await notifier.scanAndNotify();
      const results = (await community.reload()).data?.lastFraudScanResults;
      assert.deepEqual(
        results?.map((r) => [r.collectionType, r.count]),
        [
          ["Endorsements", 1],
          ["Ratings", 1],
          ["PointQualities", 1],
        ],
      );
      assert.equal(mailed.length, 1);
      await notifier.scanAndNotify();
      assert.equal(mailed.length, 1);
      assert.equal(await db.AcBackgroundJob.count(), initial);
    },
  );

  await ctx.test(
    "a failed audit rolls back deletion, and retry commits only one audit and recount",
    async (t) => {
      const requested = await job("delete-one-item", "endorsements", [vote.id]);
      const fail = t.mock.method(db.GeneralDataStore, "create", async () => {
        throw new Error("failed audit");
      });
      await assert.rejects(run(requested), /failed audit/);
      fail.mock.restore();
      assert.equal((await vote.reload()).deleted, false);
      assert.equal((await post.reload()).counter_endorsements_up, 1);
      assert.equal(
        (await community.reload()).data?.fraudDeletionsAuditLogs,
        undefined,
      );
      await run(requested);
      await run(requested);
      assert.equal(await db.Endorsement.findByPk(vote.id), null);
      assert.equal((await post.reload()).counter_endorsements_up, 0);
      const logs = (await community.reload()).data?.fraudDeletionsAuditLogs;
      assert.equal(logs?.length, 1);
      assert.equal(
        (await db.AcBackgroundJob.findByPk(requested.jobId))?.progress,
        100,
      );
      const data = (await db.GeneralDataStore.findByPk(logs![0].logId))?.data;
      assert.deepEqual(data?.deleteData, {
        userId: user.id,
        communityId: community.id,
        requestedIdsToDelete: [vote.id],
        idsToDelete: [vote.id],
      });
    },
  );

  await ctx.test(
    "fraud deletion preserves one vote per dimension and refreshes rating totals",
    async () => {
      const second = await rating(post.id, 0, 4);
      const third = await rating(post.id, 1, 0);
      const fourth = await rating(post.id, 1, 3);
      const ids = [first.id, second.id, third.id, fourth.id];
      await run(await job("delete-items", "ratings", ids));
      const remaining = await db.Rating.findAll({
        where: { post_id: post.id },
        order: [["type_index", "asc"]],
      });
      assert.deepEqual(
        remaining.map((item) => item.type_index),
        [0, 1],
      );
      const ratings = (await post.reload()).public_data?.ratings;
      for (const item of remaining)
        assert.deepEqual(ratings?.[item.type_index], {
          sum: item.value,
          count: 1,
          averageRating: item.value,
        });
      assert.equal((await outside.reload()).deleted, false);
    },
  );

  await ctx.test(
    "single fraud removals update quality, point and post counters",
    async () => {
      await run(await job("delete-one-item", "pointQualities", [quality.id]));
      assert.equal((await point.reload()).counter_quality_down, 0);
      await run(await job("delete-one-item", "points", [point.id]));
      assert.equal((await post.reload()).counter_points, 0);
      await run(await job("delete-one-item", "posts", [post.id]));
      assert.equal((await group.reload()).counter_posts, 0);
      assert.equal(
        (await community.reload()).data?.fraudDeletionsAuditLogs?.length,
        5,
      );
      assert.equal(
        (await other.community.reload()).data?.fraudDeletionsAuditLogs,
        undefined,
      );
    },
  );
  await checkReports(fixture, community);
}
