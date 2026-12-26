import { Queue } from "bullmq";
import type { Response } from "express";
import type { YpRequest } from "../../httpTypes.js";
import { queueOptions } from "../../services/workers/queue.js";
import log from "../../utils/loggerTs.js";
import type { Audio, Video } from "../instances.js";
import type { ModelRegistry } from "../types.js";
import type {
  EncodingCallback,
  EncodingOptions,
  EncodingStatus,
} from "./types.js";

type MediaKind = "Audio" | "Video";
interface EncodingJob {
  fileKey: string;
  duration: string;
  flacFilename: string;
  portrait?: boolean;
  thumbnailPattern?: string;
  acBackgroundJobId: number;
}
interface EncoderQueue {
  add(name: string, job: EncodingJob): Promise<unknown>;
}
export type CreateEncoderQueue = (name: string) => EncoderQueue;
const makeQueue: CreateEncoderQueue = (name) =>
  new Queue(name, { connection: queueOptions(process.env).connection });

// External encoders consume fixed queue names without the API's BullMQ prefix.
export function createEncoder(
  kind: MediaKind,
  models: ModelRegistry,
  factory: CreateEncoderQueue = makeQueue,
) {
  let queue: EncoderQueue | undefined;
  return (media: Audio | Video, done: EncodingCallback) => {
    if (!media?.meta?.fileKey)
      return done(new Error("Missing " + kind + " metadata"));
    const { fileKey, maxDuration, aspect } = media.meta;
    const data = {
      fileKey,
      duration: maxDuration + ".000",
      flacFilename: fileKey.slice(0, -4) + ".flac",
      ...(kind === "Video"
        ? {
            portrait: aspect ? aspect === "portrait" : undefined,
            thumbnailPattern: fileKey + "_thumbs-" + media.id + "-{count}",
          }
        : {}),
    };
    models.AcBackgroundJob.createJob(data, {}, async (error, id) => {
      if (error || id === undefined)
        return done(error ?? new Error("Missing background job id"));
      try {
        queue ??= factory(kind + "Encoding");
        await queue.add(kind.toLowerCase() + "-encoding", {
          ...data,
          acBackgroundJobId: id,
        });
      } catch (queueError) {
        return done(queueError);
      }
      done(null, { Job: { Id: id } });
    });
  };
}

export async function startEncoding(
  media: Audio | Video,
  options: EncodingOptions,
  res: Response,
  start: (done: EncodingCallback) => void,
) {
  try {
    if (!media.meta) throw new Error("Missing upload metadata");
    const limit =
      "viewable" in media
        ? options.videoPostUploadLimitSec || options.videoPointUploadLimitSec
        : options.audioPostUploadLimitSec || options.audioPointUploadLimitSec;
    const maxDuration = limit ? Math.min(parseInt(String(limit)), 600) : "600";
    media.meta = { ...media.meta, maxDuration };
    if ("viewable" in media) {
      media.public_meta ??= {};
      if (options.aspect === "portrait" || options.aspect === "landscape") {
        media.meta.aspect = options.aspect;
        media.public_meta = { ...media.public_meta, aspect: options.aspect };
      }
    }
    await media.save();
    start((error, result) => {
      if (error || !result) {
        log.error("Could not start transcoding job", { error });
        res.sendStatus(500);
      } else res.send({ transcodingJobId: result.Job.Id });
    });
  } catch (error) {
    log.error("Could not start transcoding job", { error });
    res.sendStatus(500);
  }
}

export async function encodingStatus(
  models: ModelRegistry,
  req: YpRequest,
  res: Response,
  video?: Video,
) {
  try {
    const job = await models.AcBackgroundJob.findByPk(req.body.jobId);
    if (!job) return res.sendStatus(404);
    const data: EncodingStatus | null = job.data;
    if (!data || data.status === "Error") return res.sendStatus(500);
    const result = { status: data.status, statusDetail: "" };
    if (data.status === "Complete" && video) {
      await new Promise<void>((resolve, reject) =>
        models.Video.setupThumbnailsAfterTranscoding(
          video,
          data.finalDuration ?? 0,
          req,
          (error) => (error ? reject(error) : resolve()),
        ),
      );
      return res.send({
        ...result,
        videoUrl: models.Video.getFullUrl(video.meta),
      });
    }
    res.send(result);
  } catch (error) {
    log.error("Could not get transcoding status", { error });
    res.sendStatus(500);
  }
}
