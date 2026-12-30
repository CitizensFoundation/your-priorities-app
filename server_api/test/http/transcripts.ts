import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
import type { Post, Point } from "../../src/models/instances.js";

export async function checkTranscripts(
  { ctx, db, user, request, jobs }: HttpFixture,
  post: Post,
  point: Point,
) {
  const video = await db.Video.create({
    user_id: user.id,
    ip_address: "127.0.0.1",
    user_agent: "test",
    meta: { fileKey: "example.mp4", transcript: { text: "From a video" } },
  });
  const base = "/posts/" + post.id;
  await ctx.test(
    "video transcript completion, edits and inactive polling do not restart moderation",
    async () => {
      const uri = base + "/videoTranscriptStatus";
      await post.update({
        public_data: {
          ...post.public_data,
          transcript: {
            videoId: video.id,
            inProgress: true,
            inProgressDate: new Date(),
          },
        },
      });
      const start = jobs.length;
      assert.deepEqual(await (await request(uri)).json(), {
        text: "From a video",
      });
      assert.equal(
        (await post.reload()).public_data?.transcript?.inProgress,
        false,
      );
      assert.equal(jobs[start].name, "process-moderation");
      assert.deepEqual(await (await request(uri)).json(), {
        noInProgress: true,
      });
      assert.equal(jobs.length, start + 1);
      assert.equal(
        (
          await request(base + "/editTranscript", "PUT", {
            content: "Edited video",
          })
        ).status,
        200,
      );
      await post.reload();
      assert.equal(post.public_data?.transcript?.text, "Edited video");
      assert.equal(post.public_data?.transcript?.userEdited, true);
    },
  );
  await ctx.test(
    "an older audio job times out and a current job returns its stored error",
    async () => {
      const uri = base + "/audioTranscriptStatus";
      const audio = await db.Audio.create({
        user_id: user.id,
        ip_address: "127.0.0.1",
        user_agent: "test",
        meta: { fileKey: "example.mp3", transcript: { error: "No text" } },
      });
      await post.update({
        public_data: {
          ...post.public_data,
          transcript: {
            audioId: audio.id,
            inProgress: true,
            inProgressDate: new Date(0),
          },
        },
      });
      assert.deepEqual(await (await request(uri)).json(), { error: "Timeout" });
      assert.equal(
        (await post.reload()).public_data?.transcript?.error,
        "Timeout",
      );
      await post.update({
        public_data: {
          ...post.public_data,
          transcript: {
            audioId: audio.id,
            inProgress: true,
            inProgressDate: new Date(),
          },
        },
      });
      assert.deepEqual(await (await request(uri)).json(), { error: "No text" });
      assert.equal(
        (await post.reload()).public_data?.transcript?.inProgress,
        false,
      );
    },
  );
  await ctx.test(
    "polling a completed point video twice creates one transcript revision",
    async () => {
      const uri = "/points/" + point.id + "/videoTranscriptStatus";
      await point.addPointVideo(video);
      const where = { point_id: point.id };
      const before = await db.PointRevision.count({ where });
      for (let i = 0; i < 2; i++) {
        const response = await request(uri);
        assert.equal(response.status, 200);
        const body = (await response.json()) as {
          point: { PointRevisions: { content: string }[] };
        };
        assert.equal(body.point.PointRevisions.at(-1)?.content, "From a video");
      }
      assert.equal(await db.PointRevision.count({ where }), before + 1);
    },
  );
}
