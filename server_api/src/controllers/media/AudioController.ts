import type { ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";

export class AudioController {
  static readonly support: ApiHandler = (_req, res) => {
    res.send({
      hasAudioUploadSupport:
        process.env.S3_AUDIO_UPLOAD_BUCKET != null &&
        process.env.S3_AUDIO_PUBLIC_BUCKET != null,
    });
  };

  static readonly listen: ApiHandler = async (req, res) => {
    try {
      const audio = await models.Audio.findByPk(req.body.audioId);
      if (audio)
        await audio.increment(
          req.body.longPlaytime ? "long_listens" : "listens",
        );
    } catch (error) {
      log.error("Error setting audio increment", { error });
    }
    res.sendStatus(200);
  };

  static readonly attachToPost: ApiHandler = (req, res) =>
    models.Audio.completeUploadAndAddToCollection(req, res, {
      postId: req.params.postId,
      audioId: req.body.audioId,
      browserLanguage: req.headers["accept-language"]?.split(",")[0] ?? "en-US",
      appLanguage: req.body.appLanguage,
    });
  static readonly signUpload: ApiHandler = (req, res) =>
    models.Audio.createAndGetSignedUploadUrl(req, res);

  private static encoding(start: boolean): ApiHandler {
    return async (req, res) => {
      if (!req.user) return res.sendStatus(401);
      try {
        const audio = await models.Audio.findByPk(req.params.audioId);
        if (!audio || audio.user_id !== req.user.id) return res.sendStatus(404);
        if (start) models.Audio.startTranscoding(audio, req.body, req, res);
        else models.Audio.getTranscodingJobStatus(audio, req, res);
      } catch (error) {
        log.error("Error getting audio", { error });
        res.sendStatus(500);
      }
    };
  }
  static readonly start = AudioController.encoding(true);
  static readonly status = AudioController.encoding(false);
}
