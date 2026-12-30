import assert from "node:assert/strict";
import type { WorkerFixture } from "./index.js";
import { deletionFixture } from "./deletion.js";
import type {
  TranslationDone,
  TranslationSource,
  TranslationRequest,
} from "../../src/services/models/translation/types.js";

export async function checkToxicity(fixture: WorkerFixture) {
  const { ctx, db, jobs } = fixture;
  const { estimateToxicity } =
    await import("../../src/services/engine/moderation/toxicity_analysis.js");
  const { analysisPayload } =
    await import("../../src/services/engine/moderation/perspective_api_client.js");
  const { post, point, group, client, author } = await deletionFixture(
    fixture,
    "toxicity",
  );
  const scores = (value: number) => ({
    attributeScores: {
      TOXICITY: { summaryScore: { value } },
      INSULT: { summaryScore: { value: 0.14 } },
    },
  });
  await ctx.test(
    "Perspective requests strip markup, preserve storage choice and reject invalid input",
    () => {
      const payload = analysisPayload("<p>Example</p>", false);
      assert.equal(payload.comment.text, "Example");
      assert.equal(payload.doNotStore, false);
      assert.equal(Object.keys(payload.requestedAttributes).length, 15);
      assert.throws(() => analysisPayload("<b></b>"), /empty/);
      assert.throws(() => analysisPayload("a".repeat(20481)), /20480/);
    },
  );
  await ctx.test(
    "score boundaries distinguish flagging and notification and keep text out of analytics",
    async (t) => {
      t.mock.method(
        db.AcTranslationCache,
        "getTranslation",
        async (
          req: TranslationRequest,
          model: TranslationSource,
          done: TranslationDone,
        ) => {
          const value = await db.AcTranslationCache.getContentToTranslate(
            req,
            model,
          );
          done(null, { content: value });
        },
      );
      const job = { type: "estimate-post-toxicity", postId: post.id } as const;
      await author.update({ age_group: "0-12" });
      let expected = 0;
      for (const [value, level] of [
        [0.5, "low"],
        [0.75, "medium"],
        [0.76, "high"],
      ] as const) {
        const before = jobs.length;
        await estimateToxicity(job, async (text, noStorage) => {
          assert.equal(text, "Target Test");
          assert.equal(noStorage, true);
          return scores(value);
        });
        if (value > 0.5) expected++;
        await post.reload();
        assert.equal(post.counter_flags, expected);
        assert.equal(post.data?.moderation?.insultScore, 0.14);
        assert.equal(post.data?.moderation?.textUsedForScore, "Target Test");
        assert.equal(jobs.length - before, value > 0.75 ? 2 : 1);
        assert.partialDeepStrictEqual(jobs[before], {
          name: "delayed-job",
          data: {
            workData: {
              body: {
                type: "evaluated - post toxicity " + level,
                props: { toxicityScore: value },
              },
            },
          },
        });
        assert.doesNotMatch(
          JSON.stringify(jobs[before]),
          /Target Test|textUsedForScore|lastReportedBy|rawToxicityResults/,
        );
      }
      assert.partialDeepStrictEqual(jobs.at(-1), {
        data: {
          workData: { type: "activity.report.content", postId: post.id },
        },
      });
    },
  );
  await ctx.test(
    "scoring uses the latest revision, protects private groups and tolerates unsupported languages",
    async (t) => {
      t.mock.method(
        db.AcTranslationCache,
        "getTranslation",
        async (
          req: TranslationRequest,
          model: TranslationSource,
          done: TranslationDone,
        ) => {
          const value = await db.AcTranslationCache.getContentToTranslate(
            req,
            model,
          );
          done(null, { content: value });
        },
      );
      await group.update({ access: 2, objectives: "Community input" });
      for (const content of ["Older", "Newer"])
        await db.PointRevision.create({
          ...client,
          point_id: point.id,
          user_id: point.user_id,
          content,
          status: "published",
          value: 1,
        });
      await estimateToxicity(
        { type: "estimate-point-toxicity", pointId: point.id },
        async (text, noStorage) => {
          assert.equal(text, "Newer");
          assert.equal(noStorage, true);
          return scores(0.86);
        },
      );
      assert.equal((await point.reload()).counter_flags, 1);
      assert.partialDeepStrictEqual(jobs.at(-1), {
        data: {
          workData: {
            type: "activity.report.content",
            postId: post.id,
            pointId: point.id,
          },
        },
      });
      const task = {
        type: "estimate-collection-toxicity",
        collectionType: "group",
        collectionId: group.id,
      } as const;
      await estimateToxicity(task, async () => undefined);
      assert.equal((await group.reload()).counter_flags, 0);
      await estimateToxicity(task, async (text, noStorage) => {
        assert.equal(text, "toxicity Community input");
        assert.equal(noStorage, true);
        return scores(0.69);
      });
      assert.equal((await group.reload()).counter_flags, 1);
    },
  );
}
