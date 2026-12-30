import test from "node:test";
import assert from "node:assert/strict";
import { DataTypes } from "../models/schema.js";
import type {
  Audio as AudioRecord,
  Video as VideoRecord,
} from "../models/instances.js";
import type { BackendSequelize, ColumnTypes } from "../models/types.js";
import type { CreateEncoderQueue } from "../models/media/encoding.js";
import type { Done } from "../models/methods.js";
type Payload = Parameters<ReturnType<CreateEncoderQueue>["add"]>[1];

test("media encoding queues are created lazily and reused", async () => {
  const createdQueueNames: string[] = [];
  const addedJobs: { queue: string; name: string; data: Payload }[] = [];

  class FakeQueue {
    constructor(readonly name: string) {
      createdQueueNames.push(name);
    }

    async add(name: string, data: Payload) {
      addedJobs.push({ queue: this.name, name, data });
    }
  }

  const createMediaModel = <T>(
    define: (
      sequelize: BackendSequelize,
      types: ColumnTypes,
      factory: CreateEncoderQueue,
    ) => T,
  ) => {
    function MediaModel() {}

    const sequelize = {
      define() {
        return MediaModel;
      },
      models: {
        AcBackgroundJob: {
          createJob(_data: unknown, _options: unknown, callback: Done<number>) {
            callback(null, 42);
          },
        },
      },
    };

    return define(
      sequelize as unknown as BackendSequelize,
      DataTypes,
      (name) => new FakeQueue(name),
    );
  };

  const Audio = createMediaModel((await import("../models/audio.js")).default);
  const Video = createMediaModel((await import("../models/video.js")).default);

  assert.deepEqual(createdQueueNames, []);

  const startAudioJob = () =>
    new Promise((resolve, reject) => {
      Audio.startYrpriEncoderTranscodingJob(
        { meta: { fileKey: "audio.mp4", maxDuration: 10 } } as AudioRecord,
        (error, result) => (error ? reject(error) : resolve(result)),
      );
    });

  await startAudioJob();
  await startAudioJob();
  assert.deepEqual(createdQueueNames, ["AudioEncoding"]);

  await new Promise((resolve, reject) => {
    Video.startYrpriEncoderTranscodingJob(
      {
        id: 7,
        meta: { aspect: "landscape", fileKey: "video.mp4", maxDuration: 20 },
      } as VideoRecord,
      (error, result) => (error ? reject(error) : resolve(result)),
    );
  });

  assert.deepEqual(createdQueueNames, ["AudioEncoding", "VideoEncoding"]);
  assert.deepEqual(
    addedJobs.map(({ queue, name }) => ({ queue, name })),
    [
      { queue: "AudioEncoding", name: "audio-encoding" },
      { queue: "AudioEncoding", name: "audio-encoding" },
      { queue: "VideoEncoding", name: "video-encoding" },
    ],
  );
  assert.deepEqual(addedJobs[0].data, {
    fileKey: "audio.mp4",
    duration: "10.000",
    flacFilename: "audio.flac",
    acBackgroundJobId: 42,
  });
  assert.deepEqual(addedJobs[2].data, {
    fileKey: "video.mp4",
    duration: "20.000",
    flacFilename: "video.flac",
    portrait: false,
    thumbnailPattern: "video.mp4_thumbs-7-{count}",
    acBackgroundJobId: 42,
  });
});
