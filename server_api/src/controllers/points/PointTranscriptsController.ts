import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import { loadPointWithAll } from "./details.js";
import { addRevision } from "./revisions.js";
import { queueVideoTranscript } from "./transcription.js";
import { sendPointOrError } from "./responses.js";

const timeoutMs = 15 * 60 * 1000;
export class PointTranscriptsController {
  private static status(type: "audio" | "video"): ApiHandler {
    return async (req, res) => {
      try {
        const point = await loadPointWithAll(req.params.id);
        const videoId = point.PointVideos?.[0]?.id;
        const audioId = point.PointAudios?.[0]?.id;
        const video =
          type === "video" && videoId
            ? await models.Video.findByPk(videoId)
            : null;
        const audio =
          type === "audio" && audioId
            ? await models.Audio.findByPk(audioId)
            : null;
        const media = video ?? audio;
        if (!media) return res.sendStatus(500);
        const transcript = media.meta?.transcript;
        if (transcript?.text) {
          if (!req.user) return res.sendStatus(401);
          if (point.PointRevisions?.at(-1)?.content === transcript.text)
            return res.send({ point });
          await addRevision(req, point, transcript.text);
          const loaded = await loadPointWithAll(point.id);
          queue.add(
            "process-moderation",
            { type: "estimate-point-toxicity", pointId: point.id },
            "high",
          );
          return res.send({ point: loaded });
        }
        if (transcript?.error) return res.send({ error: transcript.error });
        if (video) {
          if (video.meta && transcript?.inProgressDate) {
            if (
              new Date(transcript.inProgressDate).getTime() <
              Date.now() - timeoutMs
            ) {
              await video.update({
                meta: {
                  ...video.meta,
                  transcript: {
                    ...transcript,
                    inProgress: false,
                    error: "Timeout",
                  },
                },
              });
              return res.send({ error: "Timeout" });
            }
          } else if (!(await queueVideoTranscript(video, req, point))) {
            return res.send({ error: "Speech-to-text is not configured" });
          }
        }
        res.send({ inProgress: true });
      } catch (error) {
        sendPointOrError(res, null, type + "TranscriptStatus", req.user, error);
      }
    };
  }
  static readonly audio = PointTranscriptsController.status("audio");
  static readonly video = PointTranscriptsController.status("video");
}
