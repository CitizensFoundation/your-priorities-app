import type { MediaReview } from "../documents.js";
import type { Response } from "express";
import type { YpRequest } from "../../httpTypes.js";
import type { DbId, Done } from "../methods.js";
import type { Video } from "../instances.js";

export interface MediaTranscript {
  googleSpeechResponse?: object;
  inProgress?: boolean;
  inProgressDate?: string | Date;
  text?: string;
  error?: string | null;
  language?: string;
}
export interface MediaMeta extends Record<string, unknown> {
  transcript?: MediaTranscript;
  moderation?: { imageReviews?: MediaReview };
  imageLabels?: object;
  fileKey: string;
  publicBucket?: string;
  bucketName?: string;
  thumbnailBucket?: string;
  endPoint?: string;
  maxDuration?: number | string;
  aspect?: string;
  uploadUrl?: string;
}
export interface MediaTarget {
  domainId?: DbId;
  communityId?: DbId;
  groupId?: DbId;
  postId?: DbId;
  pointId?: DbId;
  videoId?: DbId;
  audioId?: DbId;
  browserLanguage?: string;
  appLanguage?: string;
}
export interface EncodingOptions {
  audioPostUploadLimitSec?: string | number;
  audioPointUploadLimitSec?: string | number;
  videoPostUploadLimitSec?: string | number;
  videoPointUploadLimitSec?: string | number;
  aspect?: string;
  maxDuration?: number | string;
}
export interface EncodingStatus {
  status?: string;
  finalDuration?: number;
}
export type EncodingResult = { Job: { Id: number } };
export type EncodingCallback = Done<EncodingResult>;
export interface MediaInstance<T> {
  createFormats(media: T): void;
  getPreSignedUploadUrl(options: EncodingOptions, done: Done<string>): void;
}
export interface MediaMethods<T> {
  defaultAttributesPublic: string[];
  getRandomFileKey(id: DbId): string;
  getFullUrl(meta: MediaMeta | null): string | undefined;
  createAndGetSignedUploadUrl(req: YpRequest, res: Response): void;
  addToPost(record: T, options: MediaTarget, done: Done): void;
  addToCollection(record: T, options: MediaTarget, done: Done): void;
  getTranscodingJobStatus(record: T, req: YpRequest, res: Response): void;
  startTranscoding(
    record: T,
    options: EncodingOptions,
    req: YpRequest,
    res: Response,
  ): void;
  completeUploadAndAddToPoint(
    req: YpRequest,
    res: Response,
    options: MediaTarget,
    done: Done,
  ): void;
  completeUploadAndAddToCollection(
    req: YpRequest,
    res: Response,
    options: MediaTarget,
  ): void;
  startTranscodingJob(record: T, done: EncodingCallback): void;
  startYrpriEncoderTranscodingJob(record: T, done: EncodingCallback): void;
  getYrpriEncoderTranscodingJobStatus(
    record: T,
    req: YpRequest,
    res: Response,
  ): void;
}
type AttachVideo = (video: Video, id: DbId, done: Done) => void;
export interface VideoMethods extends MediaMethods<Video> {
  getThumbnailUrl(video: Video, number: number): string;
  addToDomain: AttachVideo;
  addToCommunity: AttachVideo;
  addToGroup: AttachVideo;
  setupThumbnailsAfterTranscoding(
    video: Video,
    duration: number,
    req: YpRequest,
    done: Done,
  ): void;
  addZiggeoVideoToContainer(req: YpRequest, video: Video): Promise<void>;
  addZiggeoVideo(req: YpRequest, res: Response): Promise<void>;
  removeVideoFromCollection(
    req: YpRequest,
    res: Response,
    options: MediaTarget,
  ): Promise<void>;
}
