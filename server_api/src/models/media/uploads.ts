import type { Response } from "express";
import type { YpRequest } from "../../httpTypes.js";
import { getPresignedPutObjectUrlForBucket } from "../../utils/awsS3Client.js";
import log from "../../utils/loggerTs.js";
import queue from "../../services/workers/queue.cjs";
import type { Audio, Video } from "../instances.js";
import type { ModelRegistry } from "../types.js";
import type { DbId, Done } from "../methods.js";
import type { MediaMeta, EncodingOptions, MediaTarget } from "./types.js";

type Kind = "Audio" | "Video";

export function fileKey(kind: Kind, id: DbId) {
  return (
    Math.random().toString(36).substring(2, 9) +
    "_" +
    kind.toLowerCase() +
    id +
    ".mp4"
  );
}
export function publicUrl(meta: MediaMeta | null) {
  if (!meta) return;
  if (process.env.MINIO_ROOT_USER) {
    const protocol = process.env.NODE_ENV === "development" ? "" : "https://";
    return (
      protocol + meta.endPoint + "/" + meta.publicBucket + "/" + meta.fileKey
    );
  }
  return (
    "https://" + meta.publicBucket + "." + meta.endPoint + "/" + meta.fileKey
  );
}

export async function signUpload(
  media: Audio | Video,
  key: string,
  options: EncodingOptions,
  done: Done<string>,
) {
  let url: string;
  try {
    const video = "viewable" in media;
    const endPoint = process.env.S3_ENDPOINT || "s3.amazonaws.com";
    const accelEndPoint = process.env.S3_ACCELERATED_ENDPOINT || endPoint;
    const bucketName = video
      ? process.env.S3_VIDEO_UPLOAD_BUCKET
      : process.env.S3_AUDIO_UPLOAD_BUCKET;
    const publicBucket = video
      ? process.env.S3_VIDEO_PUBLIC_BUCKET
      : process.env.S3_AUDIO_PUBLIC_BUCKET;
    const contentType = video ? "video/mp4" : "audio/mp4";
    if (!bucketName) throw new Error("Upload bucket missing");
    url = await getPresignedPutObjectUrlForBucket(
      {
        Bucket: bucketName,
        Key: key,
        Expires: 3600,
        ACL: process.env.S3_FORCE_PATH_STYLE
          ? undefined
          : "bucket-owner-full-control",
        ContentType: contentType,
      },
      {
        endpoint: accelEndPoint,
        useAccelerateEndpoint: process.env.S3_ACCELERATED_ENDPOINT != null,
        region: process.env.S3_REGION,
        forcePathStyle: !!process.env.S3_FORCE_PATH_STYLE,
      },
    );
    media.meta = {
      ...media.meta,
      bucketName,
      publicBucket,
      endPoint,
      accelEndPoint,
      ...(video
        ? { thumbnailBucket: process.env.S3_VIDEO_THUMBNAIL_BUCKET }
        : {}),
      maxDuration: options.maxDuration ?? media.meta?.maxDuration,
      fileKey: key,
      contentType,
      uploadUrl: url,
    };
    await media.save();
  } catch (error) {
    return done(error);
  }
  done(null, url);
}

export async function createUpload(
  models: ModelRegistry,
  kind: Kind,
  req: YpRequest,
  res: Response,
) {
  if (!req.user) return res.sendStatus(401);
  try {
    const record = {
      user_id: req.user.id,
      user_agent: req.useragent?.source,
      ip_address: req.clientIp,
    };
    const media =
      kind === "Video"
        ? await models.Video.create(record)
        : await models.Audio.create(record);
    media.getPreSignedUploadUrl({}, (error, presignedUrl) => {
      if (error) {
        log.error("Could not sign upload", { kind, error });
        res.sendStatus(500);
      } else res.send({ presignedUrl, [kind.toLowerCase() + "Id"]: media.id });
    });
  } catch (error) {
    log.error("Could not create upload", { kind, error });
    res.sendStatus(500);
  }
}

export async function attachToPost(
  models: ModelRegistry,
  media: Audio | Video,
  options: MediaTarget,
  done: Done,
) {
  try {
    if (!options.postId) throw new Error("Missing post id");
    const post = await models.Post.findByPk(options.postId, {
      rejectOnEmpty: true,
    });
    const video = "viewable" in media;
    if (video) await post.addPostVideo(media);
    else await post.addPostAudio(media);
    if (
      process.env.GOOGLE_TRANSCODING_FLAC_BUCKET &&
      process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON
    ) {
      const target = video ? { videoId: media.id } : { audioId: media.id };
      post.public_data = {
        ...post.public_data,
        transcript: { ...target, inProgress: true, inProgressDate: new Date() },
      };
      queue.add(
        "process-voice-to-text",
        {
          browserLanguage: options.browserLanguage,
          appLanguage: options.appLanguage,
          ...(video
            ? { type: "create-video-transcript", videoId: media.id }
            : { type: "create-audio-transcript", audioId: media.id }),
        },
        "high",
      );
      await post.save();
    }
  } catch (error) {
    return done(error);
  }
  done();
}

export async function completeUpload<T extends Audio | Video>(
  media: T,
  req: YpRequest,
) {
  if (!req.user || media.user_id !== req.user.id) return false;
  if ("viewable" in media) {
    media.viewable = true;
    media.createFormats(media);
  } else {
    media.listenable = true;
    media.createFormats(media);
  }
  await media.save();
  return true;
}
