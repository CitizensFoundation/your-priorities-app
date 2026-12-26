import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import type { ApiHandler, YpRequest } from "../../httpTypes.js";
import type { Response } from "express";
import type { Point } from "../../models/instances.js";
import { getFingerprintDataFromBody } from "../../utils/fingerprint_data.js";
import { hasSpeechToTextSupport } from "../../utils/speechToTextSupport.js";
import { completed } from "../../utils/callback.js";
import {
  getBrowserLanguageFromRequest,
  getTranscriptAppLanguage,
  queueVideoTranscript,
} from "./transcription.js";
import { loadPointWithAll } from "./details.js";
import { addRevision, recordPointActivity } from "./revisions.js";
import { sendPointOrError } from "./responses.js";

async function attachVideo(req: YpRequest, res: Response, point: Point) {
  const { videoId } = req.body;
  if (!videoId) return;
  await completed((done) =>
    models.Video.completeUploadAndAddToPoint(
      req,
      res,
      { pointId: point.id, videoId },
      done,
    ),
  );
  const video = await models.Video.findByPk(videoId, { rejectOnEmpty: true });
  await queueVideoTranscript(video, req, point);
}

async function attachAudio(req: YpRequest, res: Response, point: Point) {
  const { audioId } = req.body;
  if (!audioId) return;
  await completed((done) =>
    models.Audio.completeUploadAndAddToPoint(
      req,
      res,
      { pointId: point.id, audioId },
      done,
    ),
  );
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON) {
    queue.add(
      "process-voice-to-text",
      {
        type: "create-audio-transcript",
        audioId,
        browserLanguage: getBrowserLanguageFromRequest(req),
        appLanguage: getTranscriptAppLanguage(req, point),
      },
      "high",
    );
  }
}

export class PointCreationController {
  static readonly create: ApiHandler = async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    try {
      const body = req.body;
      const groupId = Number(req.params.groupId);
      const post = await models.Post.findOne({
        where: { id: body.postId, group_id: groupId },
        attributes: ["id", "counter_points", "group_id"],
      });
      if (!post) return res.sendStatus(404);
      const point = models.Point.build({
        group_id: groupId,
        post_id: post.id,
        content: body.content || "",
        value: body.value,
        user_id: req.user.id,
        status: "published",
        language: getTranscriptAppLanguage(req),
        user_agent: req.useragent?.source,
        ip_address: req.clientIp,
        data: {
          ...getFingerprintDataFromBody(body, "point"),
          originalQueryString: body.originalQueryString,
          userLocale: body.userLocale,
          userAutoTranslate: body.userAutoTranslate,
          referrer: body.referrer,
          url: body.url,
          screen_width: body.screen_width,
        },
      });
      await models.sequelize.transaction(async (transaction) => {
        await point.save({ transaction });
        await addRevision(req, point, point.content, transaction);
        await post.increment("counter_points", { transaction });
      });
      await Promise.all([
        recordPointActivity(req, point, "activity.point.new"),
        completed((done) =>
          models.Group.addUserToGroupIfNeeded(groupId, req, done),
        ),
        completed((done) =>
          post.updateAllExternalCounters(req, "up", "counter_points", done),
        ),
        attachVideo(req, res, point),
        attachAudio(req, res, point),
      ]);
      if (point.content) {
        queue.add(
          "process-moderation",
          { type: "estimate-point-toxicity", pointId: point.id },
          "high",
        );
        queue.add(
          "process-similarities",
          { type: "update-collection", pointId: point.id },
          "low",
        );
      }
      queue.add(
        "process-moderation",
        { type: "point-review-and-annotate-images", pointId: point.id },
        "medium",
      );
      const loaded = await loadPointWithAll(point.id);
      if (hasSpeechToTextSupport() && (body.videoId || body.audioId))
        Object.assign(loaded.dataValues, {
          checkTranscriptFor: body.videoId ? "video" : "audio",
        });
      await req.redisClient.setEx("newUserPoint_" + req.user.id, 30, "{}");
      res.send(loaded);
    } catch (error) {
      if (!res.headersSent)
        sendPointOrError(res, null, "create", req.user, error);
    }
  };
}
