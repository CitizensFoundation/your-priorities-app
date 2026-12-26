import assert from "node:assert/strict";
import type { WorkerFixture } from "./index.js";
import { completed } from "../../src/utils/callback.js";

export async function checkImageGeneration({ ctx, db, user }: WorkerFixture) {
  await ctx.test(
    "image jobs keep provider details private and a successful retry clears the error",
    async (t) => {
      const { GenerativeAiWorker } =
        await import("../../src/services/workers/generativeAi.js");
      const { AoiIconGenerator } =
        await import("../../src/services/engine/allOurIdeas/iconGenerator.js");
      const { CollectionImageGenerator } =
        await import("../../src/services/llms/imageGeneration/collectionImageGenerator.js");
      const job = await db.AcBackgroundJob.createJobAsync(
        {},
        { userId: user.id },
      );
      const worker = new GenerativeAiWorker();
      const input = {
        type: "collection-image",
        jobId: job.id,
        prompt: "redacted",
        userId: user.id,
      };
      const run = (imageType: "logo" | "icon") =>
        completed(
          (done) =>
            void worker.process({ ...input, imageType }, (error) =>
              done(error),
            ),
        );
      const result = {
        imageId: 654,
        imageUrl: "https://asset.invalid/logo.png",
      };
      const generate = t.mock.method(
        CollectionImageGenerator.prototype,
        "createCollectionImage",
        async () => result,
      );
      generate.mock.mockImplementationOnce(async () => {
        throw new Error("provider details");
      });
      await assert.rejects(run("logo"), /provider details/);
      await job.reload();
      assert.ok(job.error);
      assert.doesNotMatch(job.error, /provider details/);
      await run("logo");
      await job.reload();
      assert.equal(job.progress, 100);
      assert.equal(job.error, null);
      assert.deepEqual(job.data, result);
      const icon = { imageId: 655, imageUrl: "https://asset.invalid/icon.png" };
      t.mock.method(
        AoiIconGenerator.prototype,
        "createCollectionImage",
        async () => icon,
      );
      await run("icon");
      assert.deepEqual((await job.reload()).data, icon);
      assert.equal(generate.mock.callCount(), 2);
    },
  );
}
