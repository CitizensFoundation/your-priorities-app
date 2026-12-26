import type { Response } from "express";
import type { ApiHandler, YpRequest } from "../../httpTypes.js";
import type { Video } from "../../models/instances.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { hasSpeechToTextSupport } from "../../utils/speechToTextSupport.js";

export class VideoController {
  static readonly support: ApiHandler = (_req, res) => {
    res.send({
      hasTranscriptSupport: hasSpeechToTextSupport(),
      hasVideoUploadSupport:
        process.env.S3_VIDEO_UPLOAD_BUCKET != null &&
        process.env.S3_VIDEO_PUBLIC_BUCKET != null &&
        process.env.S3_VIDEO_THUMBNAIL_BUCKET != null,
    });
  };
  static readonly view: ApiHandler = async (req, res) => {
    try {
      const video = await models.Video.findByPk(req.body.videoId);
      if (video)
        await video.increment(req.body.longPlaytime ? "long_views" : "views");
    } catch (error) {
      log.error("Error setting video increment", { error });
    }
    res.sendStatus(200);
  };

  static readonly attachToPost: ApiHandler = (req, res) =>
    models.Video.completeUploadAndAddToCollection(req, res, {
      postId: req.params.postId,
      videoId: req.body.videoId,
      browserLanguage: req.headers["accept-language"]?.split(",")[0] ?? "en-US",
      appLanguage: req.body.appLanguage,
    });
  static readonly attach: ApiHandler = (req, res) =>
    models.Video.completeUploadAndAddToCollection(req, res, {
      ...req.params,
      videoId: req.body.videoId,
    });
  static readonly remove: ApiHandler = (req, res) =>
    models.Video.removeVideoFromCollection(req, res, req.params);
  static readonly signUpload: ApiHandler = (req, res) =>
    models.Video.createAndGetSignedUploadUrl(req, res);

  private static owned(
    handler: (
      record: Video,
      req: YpRequest,
      res: Response,
    ) => void | Promise<void>,
    withImages = false,
  ): ApiHandler {
    return async (req, res) => {
      if (!req.user) return res.sendStatus(401);
      try {
        const video = await models.Video.findByPk(
          req.params.videoId,
          withImages
            ? {
                order: [
                  [
                    { model: models.Image, as: "VideoImages" },
                    "updated_at",
                    "asc",
                  ],
                ],
                include: [{ model: models.Image, as: "VideoImages" }],
              }
            : {},
        );
        if (!video || video.user_id !== req.user.id) return res.sendStatus(404);
        await handler(video, req, res);
      } catch (error) {
        log.error("Error getting video", { error });
        res.sendStatus(500);
      }
    };
  }

  static readonly start = VideoController.owned((video, req, res) =>
    models.Video.startTranscoding(video, req.body, req, res),
  );
  static readonly status = VideoController.owned((video, req, res) =>
    models.Video.getTranscodingJobStatus(video, req, res),
  );
  static readonly preview = VideoController.owned((video, _req, res) => {
    video.createFormats(video);
    const videoImages =
      video.VideoImages?.map((image) => JSON.parse(image.formats ?? "[]")[0]) ??
      [];
    res.send({ previewVideoUrl: video.formats?.[0], videoImages });
  }, true);
  static readonly setCover = VideoController.owned(async (video, req, res) => {
    video.public_meta = {
      ...video.public_meta,
      selectedVideoFrameIndex: req.body.frameIndex,
    };
    await video.save();
    res.sendStatus(200);
  });
}
