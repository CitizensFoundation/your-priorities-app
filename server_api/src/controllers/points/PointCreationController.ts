import {
  clientFields,
  type ApiHandler,
  type YpRequest,
} from "../../httpTypes.js";
import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import type { Response } from "express";
import type { Point } from "../../models/instances.js";
import { getFingerprintDataFromBody } from "../../utils/fingerprint_data.js";
import { hasSpeechToTextSupport } from "../../utils/speechToTextSupport.js";
import { completed } from "../../utils/callback.js";
import log from "../../utils/loggerTs.js";
import { savePostContribution } from "../../utils/savePostContribution.js";
import { commitGroupWrite } from "../../utils/groupPostCache.js";
import { positiveDbId } from "../../utils/is_valid_db_id.js";
import {
  getBrowserLanguageFromRequest,
  getTranscriptAppLanguage,
  queueVideoTranscript,
} from "./transcription.js";
import { voteValue } from "../shared/votes.js";
import { updateContributorMembership } from "../shared/contributionMembership.js";
import { loadPointWithAll } from "./details.js";
import { addRevision, recordPointActivity } from "./revisions.js";
import { sendPointOrError } from "./responses.js";

async function attachVideo(
  req: YpRequest,
  res: Response,
  point: Point,
  videoId?: number | string,
) {
  if (!videoId) return;
  await completed((done) =>
    models.Video.completeUploadAndAddToPoint(
      req,
      res,
      { pointId: point.id, videoId },
      done,
    ),
  );
  if (req.body.isZiggeo || !hasSpeechToTextSupport()) return;
  const video = await models.Video.findByPk(videoId, { rejectOnEmpty: true });
  await queueVideoTranscript(video, req, point);
}

async function attachAudio(
  req: YpRequest,
  res: Response,
  point: Point,
  audioId?: number,
) {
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
      const groupId = positiveDbId(req.params.groupId);
      const postId = positiveDbId(body.postId);
      const value = voteValue(body.value);
      const audioId = positiveDbId(body.audioId);
      // A Ziggeo token is an external reference, never a local video primary key.
      const videoId =
        body.isZiggeo && typeof body.videoId === "string"
          ? body.videoId
          : positiveDbId(body.videoId);
      if (
        !groupId ||
        !postId ||
        (value !== 1 && value !== -1) ||
        (body.videoId && !videoId) ||
        (body.audioId && !audioId)
      )
        return res.sendStatus(400);
      const userId = req.user.id;
      const point = models.Point.build({
        group_id: groupId,
        content: body.content || "",
        value,
        user_id: userId,
        status: "published",
        language: getTranscriptAppLanguage(req),
        ...clientFields(req),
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
      const saved = await commitGroupWrite(req.redisClient, groupId, () =>
        savePostContribution(
          models,
          res,
          { id: postId, group_id: groupId, user_id: userId },
          { value, videoId, audioId },
          async ({ transaction, post }) => {
            point.post_id = post.id;
            await point.save({ transaction });
            await addRevision(req, point, point.content, transaction);
            await post.increment("counter_points", { transaction });
            // A waiting move must see the reply and its counter changes together.
            await completed((done) =>
              post.updateAllExternalCounters(
                req,
                "up",
                "counter_points",
                done,
                transaction,
              ),
            );
            return point;
          },
        ),
      );
      if (!saved) return;
      await Promise.all([
        recordPointActivity(req, point, "activity.point.new"),
        updateContributorMembership(req, groupId, postId),
        attachVideo(req, res, point, videoId),
        attachAudio(req, res, point, audioId),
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
      const localVideo = videoId && !body.isZiggeo;
      if (hasSpeechToTextSupport() && (localVideo || audioId))
        Object.assign(loaded.dataValues, {
          checkTranscriptFor: localVideo ? "video" : "audio",
        });
      // The point has committed. A missing cache bypass can delay its
      // appearance in the list, but the client must not retry the insert.
      try {
        if (req.redisClient.isReady)
          await req.redisClient.setEx("newUserPoint_" + userId, 30, "{}");
      } catch (error) {
        log.warn("Could not bypass the point list cache", {
          pointId: point.id,
          error,
        });
      }
      res.send(loaded);
    } catch (error) {
      if (!res.headersSent)
        sendPointOrError(res, null, "create", req.user, error);
    }
  };
}
