import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
export async function checkMedia({
  ctx,
  db,
  user,
  domain,
  request,
  origin,
}: HttpFixture) {
  await ctx.test(
    "legacy redirects keep the domain constraint and old slug format",
    async () => {
      await user.update({
        legacy_new_domain_id: domain.id,
        legacy_user_id: 58,
      });
      const response = await request("/legacy/users/58-old-slug");
      assert.equal(response.status, 301);
      assert.equal(
        response.headers.get("location"),
        origin + "/user/" + user.id,
      );
      await user.update({ legacy_new_domain_id: domain.id + 1 });
      assert.equal((await request("/legacy/users/58-old-slug")).status, 404);
    },
  );
  await ctx.test(
    "video previews and counters use the signed-in owner and ordered images",
    async () => {
      const video = await db.Video.create({
        user_id: user.id,
        ip_address: "127.0.0.1",
        user_agent: "test",
        meta: {
          fileKey: "preview.mp4",
          endPoint: "example.invalid",
          publicBucket: "media",
          thumbnailBucket: "thumbs",
        },
      });
      const base = "/videos/" + video.id;
      assert.equal(
        (await request(base + "/formatsAndImages", "GET", undefined, false))
          .status,
        401,
      );
      assert.equal(
        (await request(base + "/setVideoCover", "PUT", { frameIndex: 3 }))
          .status,
        200,
      );
      assert.equal(
        (await video.reload()).public_meta?.selectedVideoFrameIndex,
        3,
      );
      await new Promise<void>((resolve, reject) =>
        db.Video.setupThumbnailsAfterTranscoding(
          video,
          20,
          {
            user: { id: user.id },
          } as import("../../src/httpTypes.js").YpRequest,
          (error) => (error ? reject(error) : resolve()),
        ),
      );
      const response = await request(base + "/formatsAndImages");
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        previewVideoUrl: db.Video.getFullUrl(video.meta),
        videoImages: [
          db.Video.getThumbnailUrl(video, 1),
          db.Video.getThumbnailUrl(video, 2),
        ],
      });
      assert.equal(
        (
          await request("/videos/videoView", "PUT", {
            longPlaytime: true,
            videoId: video.id,
          })
        ).status,
        200,
      );
      assert.equal(Number((await video.reload()).long_views), 1);
      assert.equal(
        (
          await request("/audios/999/getTranscodingJobStatus", "PUT", {
            jobId: 1,
          })
        ).status,
        404,
      );
    },
  );
}
