"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const createDataTypesStub = () =>
  new Proxy(
    {},
    {
      get() {
        return {};
      },
    },
  );

test("media encoding queues are created lazily and reused", async () => {
  const createdQueueNames = [];
  const addedJobs = [];

  class FakeQueue {
    constructor(name) {
      this.name = name;
      createdQueueNames.push(name);
    }

    async add(name, data) {
      addedJobs.push({ queue: this.name, name, data });
    }
  }

  const createMediaModel = (define) => {
    function MediaModel() {}

    const sequelize = {
      define() {
        return MediaModel;
      },
      models: {
        AcBackgroundJob: {
          createJob(_data, _options, callback) {
            callback(null, 42);
          },
        },
      },
    };

    return define(
      sequelize,
      createDataTypesStub(),
      (name) => new FakeQueue(name),
    );
  };

  const Audio = createMediaModel((await import("../models/audio.js")).default);
  const Video = createMediaModel((await import("../models/video.js")).default);

  assert.deepEqual(createdQueueNames, []);

  const startAudioJob = () =>
    new Promise((resolve, reject) => {
      Audio.startYrpriEncoderTranscodingJob(
        { meta: { fileKey: "audio.mp4", maxDuration: 10 } },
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
      },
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
