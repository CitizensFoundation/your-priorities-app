import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { overlap } from "../workers/overlap.js";
import { analyseRatingsForCommunity } from "../../src/scripts/analyseRatingsForCommunity.js";
import { analyseEndorsementsForCommunity } from "../../src/scripts/endorsementFraudDetection/analyseEndorsementsForCommunity.js";
import { bulkDeleteDuplicateEndorsmentsFromUrl } from "../../src/scripts/endorsementFraudDetection/bulkDeleteDuplicateEndorsmentsFromUrl.js";

import { inputFile } from "./input.js";
import { parseCsv } from "./csv.js";
import { csvRow } from "../../src/utils/csv.js";

export async function checkVotingCommands(fixture: WorkerFixture) {
  const { ctx, db, user } = fixture;
  for (const waitingOn of ["vote", "group", "community"] as const) {
    await ctx.test(
      "duplicate cleanup revalidates the community while waiting on a " +
        waitingOn,
      async (t) => {
        const { community, group, post, vote, client } = await deletionFixture(
          fixture,
          "vote-lock-" + waitingOn,
        );
        const other = await deletionFixture(fixture, "vote-other-" + waitingOn);
        await db.Endorsement.create({
          ...client,
          user_id: user.id,
          post_id: post.id,
          value: -1,
          status: "active",
        });
        await post.update({ counter_endorsements_down: 1 });
        const id = String(community.id);
        const input = await inputFile(
          t,
          await analyseEndorsementsForCommunity(db, [id]),
        );
        const incoming = waitingOn === "community";
        const hook = "count-duplicate-deletions";
        let writes = 0;
        db.Endorsement.addHook("beforeBulkUpdate", hook, () => {
          writes++;
        });
        try {
          await overlap(
            db,
            (transaction) => {
              if (waitingOn === "vote")
                return db.Endorsement.findByPk(vote.id, {
                  transaction,
                  lock: transaction.LOCK.UPDATE,
                });
              if (waitingOn === "group")
                return group.update(
                  { community_id: other.community.id },
                  { transaction },
                );
              return db.Community.findByPk(community.id, {
                transaction,
                lock: transaction.LOCK.NO_KEY_UPDATE,
              });
            },
            async () => {
              const cleanup = bulkDeleteDuplicateEndorsmentsFromUrl(db, [
                id,
                input,
              ]);
              if (incoming) assert.equal(await cleanup, 1);
              else
                await assert.rejects(
                  cleanup,
                  /outside selected community|changed community/,
                );
            },
            async (transaction) => {
              if (waitingOn === "vote") {
                const { moveGroupToCommunity } =
                  await import("../../src/scripts/moveGroupToCommunity.js");
                await moveGroupToCommunity(db, [
                  String(group.id),
                  String(other.community.id),
                ]);
              }
              if (incoming)
                await other.group.update(
                  { community_id: community.id },
                  { transaction },
                );
            },
          );
        } finally {
          db.Endorsement.removeHook("beforeBulkUpdate", hook);
        }
        assert.equal(writes, incoming ? 1 : 0);
        assert.equal(
          await db.Endorsement.count({ where: { post_id: post.id } }),
          incoming ? 1 : 2,
        );
        if (incoming) {
          assert.equal((await community.reload()).counter_posts, 2);
          assert.equal(community.counter_points, 2);
        } else {
          assert.equal((await group.reload()).community_id, other.community.id);
          assert.equal((await post.reload()).counter_endorsements_up, 1);
          assert.equal(post.counter_endorsements_down, 1);
        }
      },
    );
  }
  await ctx.test(
    "duplicate cleanup waits on the post before the vote and rejects a stale report",
    async (t) => {
      const { community, post, vote, client } = await deletionFixture(
        fixture,
        "cleanup-locks",
      );
      await db.Endorsement.create({
        ...client,
        user_id: user.id,
        post_id: post.id,
        value: -1,
        status: "active",
      });
      await post.update({ counter_endorsements_down: 1 });
      const id = String(community.id);
      const report = await analyseEndorsementsForCommunity(db, [id]);
      const input = await inputFile(t, report);
      await overlap(
        db,
        (transaction) =>
          db.Post.findByPk(post.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        () =>
          assert.rejects(
            bulkDeleteDuplicateEndorsmentsFromUrl(db, [
              id,
              input,
              "--allow-singles",
            ]),
            /mismatched/,
          ),
        async (transaction) => {
          await db.sequelize.query("SET LOCAL lock_timeout = '750ms'", {
            transaction,
          });
          await vote.update({ value: 2 }, { transaction });
        },
      );
      assert.equal((await vote.reload()).value, 2);
      assert.equal(vote.deleted, false);
      assert.equal((await post.reload()).counter_endorsements_up, 1);
      assert.equal(post.counter_endorsements_down, 1);
    },
  );
  await ctx.test(
    "duplicate-vote CSV matches stored votes and community, deduplicates sections, and never removes the previous survivor",
    async (t) => {
      const { community, group, post, client, author, vote } =
        await deletionFixture(fixture, "duplicate-report");
      const foreign = await deletionFixture(fixture, "foreign-report");
      const id = String(community.id),
        gid = String(group.id);
      await post.update({ name: 'Title, "quoted"' });
      await vote.update({ user_agent: "+test, browser" });
      await author.update({
        email: "someone_anonymous@citizens.is",
        profile_data: { isAnonymousUser: true },
      });
      const second = await db.Endorsement.create({
        ...client,
        user_agent: vote.user_agent,
        post_id: post.id,
        value: -1,
        user_id: user.id,
        status: "active",
      });
      const report = await analyseEndorsementsForCommunity(db, [id, gid]);
      const rows = parseCsv(report).filter((row) => !row[0]);
      assert.deepEqual(
        rows.map((row) => Number(row[1])),
        [vote.id, second.id],
      );
      assert.equal(rows[0][10], post.name);
      const outside = await analyseEndorsementsForCommunity(db, [
        id,
        String(foreign.group.id),
      ]);
      assert.equal(
        parseCsv(outside).some((row) => !row[0]),
        false,
      );
      const other = await inputFile(
        t,
        report +
          csvRow([
            "",
            foreign.vote.id,
            1,
            "",
            "",
            "",
            foreign.client.ip_address,
            foreign.author.id,
            "",
            foreign.post.id,
            "",
            foreign.client.user_agent,
          ]),
      );
      await assert.rejects(
        bulkDeleteDuplicateEndorsmentsFromUrl(db, [id, other]),
        /outside selected community/,
      );
      const stale = await inputFile(
        t,
        report.replaceAll("+test, browser", "new browser"),
      );
      await assert.rejects(
        bulkDeleteDuplicateEndorsmentsFromUrl(db, [id, stale]),
        /mismatched/,
      );
      assert.equal(
        await db.Endorsement.count({ where: { post_id: post.id } }),
        2,
      );
      const conflicting = await inputFile(
        t,
        report + report.replaceAll("+test, browser", "different"),
      );
      await assert.rejects(
        bulkDeleteDuplicateEndorsmentsFromUrl(db, [id, conflicting]),
        /Conflicting rows/,
      );
      const file = await inputFile(t, report + report);
      assert.equal(
        await bulkDeleteDuplicateEndorsmentsFromUrl(db, [
          id,
          file,
          "--allow-singles",
        ]),
        1,
      );
      assert.equal(await db.Endorsement.findByPk(vote.id), null);
      assert.ok(await db.Endorsement.findByPk(second.id));
      assert.equal((await post.reload()).counter_endorsements_down, 1);
      assert.equal(post.counter_endorsements_up, 0);
      assert.equal(
        await bulkDeleteDuplicateEndorsmentsFromUrl(db, [
          id,
          file,
          "--allow-singles",
        ]),
        0,
      );
      assert.ok(await db.Endorsement.findByPk(second.id));
      const single = await inputFile(
        t,
        csvRow(
          rows[1].map((item, index) => (index === 2 ? Number(item) : item)),
        ),
      );
      assert.equal(
        await bulkDeleteDuplicateEndorsmentsFromUrl(db, [id, single, "false"]),
        0,
      );
      assert.equal(
        await bulkDeleteDuplicateEndorsmentsFromUrl(db, [
          id,
          single,
          "--allow-singles",
        ]),
        1,
      );
      assert.ok(await db.Endorsement.findByPk(foreign.vote.id));
      const rating = await db.Rating.create({
        ...client,
        post_id: post.id,
        value: 3,
        type_index: 0,
        user_id: user.id,
      });
      const values = parseCsv(
        await analyseRatingsForCommunity(db, [id]),
      ).filter((row) => !row[0]);
      assert.equal(values.length, 2);
      assert.equal(values[0][1], String(rating.id));
      assert.equal(values[0][2], "3");
    },
  );
}
