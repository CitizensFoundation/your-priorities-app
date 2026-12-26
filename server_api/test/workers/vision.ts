import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import type { WorkerFixture } from "./index.js";
import { deletionFixture } from "./deletion.js";

export async function checkVision(fixture: WorkerFixture) {
  const { ctx, db, jobs } = fixture;
  const { reviewMedia } =
    await import("../../src/services/engine/moderation/image_labeling/ImageLabelingBase.js");
  const { downloadImage, verdict } =
    await import("../../src/services/engine/moderation/image_labeling/vision.js");
  const { client, post, group, community, point } = await deletionFixture(
    fixture,
    "vision",
  );
  const server = createServer((req, res) => {
    res.setHeader(
      "content-type",
      req.url === "/wrong" ? "text/html" : "application/octet-stream",
    );
    res.end(req.url === "/empty.jpg" ? "" : req.url);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  ctx.after(async () => {
    server.close();
    await once(server, "close");
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const image = (url: string) =>
    db.Image.create({
      ...client,
      formats: JSON.stringify([base + "/small.jpg", base + url]),
    });
  await ctx.test(
    "image checks reject empty downloads and distinguish moderator notices from flags",
    async () => {
      await assert.rejects(downloadImage(base + "/wrong"), /content type/);
      await assert.rejects(downloadImage(base + "/empty.jpg"), /Empty image/);
      assert.equal(verdict({ racy: "VERY_LIKELY" }), 1);
      assert.equal(verdict({ medical: "VERY_LIKELY" }), 2);
      assert.equal(verdict({ spoof: "LIKELY" }), 0);
      assert.equal(verdict({ spoof: "VERY_LIKELY" }), 1);
    },
  );
  await ctx.test(
    "media reviews skip duplicates and retries and sample three different video frames",
    async () => {
      const header = await image("/header.png");
      await post.addPostImage(header);
      await post.addPostHeaderImage(header);
      const video = await db.Video.create({
        ...client,
        meta: { fileKey: "review.mp4" },
      });
      await post.addPostVideo(video);
      for (let n = 0; n < 4; n++)
        await video.addVideoImage(await image(`/${n}.jpg`));
      const calls: string[] = [];
      const annotate = async (content: Buffer) => {
        calls.push(content.toString());
        return {
          safeSearchAnnotation: { violence: "VERY_LIKELY" },
          labelAnnotations: [{ description: "example" }],
        };
      };
      const before = jobs.length;
      for (let i = 0; i < 2; i++)
        await reviewMedia(
          { type: "post-review-and-annotate-images", postId: post.id },
          annotate,
        );
      assert.equal(calls.length, 4);
      assert.equal(new Set(calls).size, 4);
      assert.equal(calls[0], "/header.png");
      await post.reload();
      assert.equal(post.data?.moderation?.imageReviews?.length, 4);
      assert.equal(post.data?.labels?.images?.length, 4);
      assert.equal(post.counter_flags, 1);
      assert.equal(
        (await video.reload()).meta?.moderation?.imageReviews?.mediaType,
        "Video",
      );
      assert.equal(jobs.length, before + 1);
      assert.partialDeepStrictEqual(jobs[before], {
        data: {
          workData: {
            postId: post.id,
            groupId: group.id,
            type: "activity.report.content",
          },
        },
      });
    },
  );
  await ctx.test(
    "group category icons, community branding and point thumbnails use the same moderation rules",
    async () => {
      const category = await db.Category.create({
        name: "Review",
        description: "Test",
        group_id: group.id,
      });
      await category.addCategoryIconImage(await image("/category.png"));
      await community.addCommunityLogoImage(await image("/community.png"));
      const video = await db.Video.create({
        ...client,
        meta: { fileKey: "test.mp4" },
      });
      await video.addVideoImage(await image("/point.jpg"));
      await point.addPointVideo(video);
      const before = jobs.length;
      const annotate = async () => ({
        safeSearchAnnotation: { adult: "LIKELY" },
      });
      await reviewMedia(
        {
          type: "collection-review-and-annotate-images",
          collectionId: group.id,
          collectionType: "group",
        },
        annotate,
      );
      await reviewMedia(
        {
          type: "collection-review-and-annotate-images",
          collectionId: community.id,
          collectionType: "community",
        },
        annotate,
      );
      await reviewMedia(
        { type: "point-review-and-annotate-images", pointId: point.id },
        annotate,
      );
      for (const model of [group, community, point])
        assert.equal((await model.reload()).counter_flags, 1);
      assert.equal(jobs.length, before);
    },
  );
}
