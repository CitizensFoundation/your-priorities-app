import { once } from "node:events";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import assert from "node:assert/strict";
import type { WorkerFixture } from "./index.js";
import { completed } from "../../src/utils/callback.js";
import {
  FlacUnavailable,
  withFlacFile,
} from "../../src/services/engine/speech/flac.js";
import { speechLanguage } from "../../src/services/engine/speech/language.js";

export async function checkSpeech({ ctx, db, user, jobs }: WorkerFixture) {
  const { transcriptWorker } =
    await import("../../src/services/workers/speech_to_text.js");
  const common = {
    ip_address: "127.0.0.1",
    user_agent: "tests",
    user_id: user.id,
  };
  const video = await db.Video.create({
    ...common,
    meta: { fileKey: "collection/clip.mp4", publicBucket: "media" },
  });
  const payload = {
    type: "create-video-transcript",
    videoId: video.id,
    appLanguage: "is",
  } as const;
  await ctx.test(
    "speech uses the FLAC object and saves all recognized segments without stale errors",
    async () => {
      assert.equal(speechLanguage({ appLanguage: "zh_tw" }), "cmn-Hant-TW");
      assert.equal(speechLanguage({ appLanguage: "no" }), "nb-NO");
      assert.equal(speechLanguage({ appLanguage: "ro_md" }), "ro-RO");
      assert.equal(speechLanguage({ browserLanguage: "en-gb" }), "en-GB");
      assert.equal(
        speechLanguage({ appLanguage: "other", browserLanguage: "pt" }),
        "pt-PT",
      );
      await completed((done) =>
        transcriptWorker(() => undefined).process(payload, done),
      );
      assert.equal(
        (await video.reload()).meta?.transcript?.error,
        "Speech-to-text is not configured",
      );
      const result = transcriptWorker(() => async (source, language) => {
        assert.deepEqual(source, {
          bucket: "media",
          key: "collection/clip.flac",
        });
        assert.equal(language, "is-IS");
        return {
          results: [
            { alternatives: [{ transcript: "First" }] },
            { alternatives: [] },
            { alternatives: [{ transcript: "Second" }] },
          ],
        };
      });
      await completed((done) => result.process(payload, done));
      assert.partialDeepStrictEqual((await video.reload()).meta, {
        fileKey: "collection/clip.mp4",
        transcript: { text: "First\nSecond", inProgress: false, error: null },
      });
      const empty = transcriptWorker(() => async () => ({ results: [] }));
      await completed((done) => empty.process(payload, done));
      assert.equal((await video.reload()).meta?.transcript?.text, undefined);
      assert.equal(video.meta?.transcript?.error, "Found no text");
    },
  );
  await ctx.test(
    "only unavailable audio retries, at most six times, with increasing backoff",
    async () => {
      const retry = transcriptWorker(() => async () => {
        throw new FlacUnavailable();
      });
      const before = jobs.length;
      for (let i = 0; i <= 6; i++) {
        await completed((done) =>
          retry.process({ ...payload, transcriptRetryCount: i }, done),
        );
        if (i < 6) {
          assert.equal(
            (await video.reload()).meta?.transcript?.inProgress,
            true,
          );
          assert.partialDeepStrictEqual(jobs[before + i], {
            name: "process-voice-to-text",
            priority: "medium",
            options: { delay: (i + 1) * 10000 },
            data: { ...payload, transcriptRetryCount: i + 1 },
          });
        }
      }
      assert.partialDeepStrictEqual((await video.reload()).meta?.transcript, {
        inProgress: false,
        error: "Found no audio file",
      });
      const failure = transcriptWorker(() => async () => {
        throw new Error("provider response");
      });
      await completed((done) => failure.process(payload, done));
      assert.equal(
        (await video.reload()).meta?.transcript?.error,
        "Speech recognition failed",
      );
      assert.equal(jobs.length, before + 6);
    },
  );
  await ctx.test(
    "HTTP audio keeps query parameters, rejects empty files and cleans up temporary downloads",
    async (t) => {
      const server = createServer((req, res) => {
        res.end(req.url === "/track.flac?id=7" ? "fixture" : "");
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      t.after(async () => {
        server.close();
        await once(server, "close");
      });
      const address = server.address();
      assert.ok(address && typeof address === "object");
      const origin = `http://127.0.0.1:${address.port}`;
      const audio = await db.Audio.create({
        ...common,
        formats: [origin + "/track.mp3?id=7"],
      });
      let local = "";
      const fake = transcriptWorker(
        () => async (source) =>
          withFlacFile(source, async (file) => {
            local = file;
            return {
              results: [
                {
                  alternatives: [{ transcript: await readFile(file, "utf8") }],
                },
              ],
            };
          }),
      );
      await completed((done) =>
        fake.process(
          {
            type: "create-audio-transcript",
            audioId: audio.id,
            browserLanguage: "en",
          },
          done,
        ),
      );
      assert.equal((await audio.reload()).meta?.transcript?.text, "fixture");
      await assert.rejects(stat(local), { code: "ENOENT" });
      await assert.rejects(
        withFlacFile({ url: origin + "/missing" }, async () => {}),
        FlacUnavailable,
      );
      await assert.rejects(
        withFlacFile({ url: origin + "/track.flac?id=7" }, async (file) => {
          local = file;
          throw new Error("upload failed");
        }),
        /upload failed/,
      );
      await assert.rejects(stat(local), { code: "ENOENT" });
    },
  );
}
