import type { YpRequest } from "../../httpTypes.js";
import type { Point, Video } from "../../models/instances.js";
import { hasSpeechToTextSupport } from "../../utils/speechToTextSupport.js";
import queue from "../../services/workers/queue.cjs";

export function getBrowserLanguageFromRequest(req: YpRequest) {
  return req.headers["accept-language"]?.split(",")[0].trim() || "en-US";
}
export function getTranscriptAppLanguage(
  req: YpRequest,
  point?: Pick<Point, "language" | "data">,
): string {
  for (const language of [
    point?.language,
    req.body?.appLanguage,
    point?.data?.userLocale,
    req.body?.userLocale,
  ])
    if (typeof language === "string" && language) return language;
  return getBrowserLanguageFromRequest(req);
}

export async function queueVideoTranscript(
  video: Video,
  req: YpRequest,
  point: Pick<Point, "id" | "language" | "data">,
) {
  if (!hasSpeechToTextSupport()) return false;
  if (!video.meta)
    throw new Error("Video metadata is required for transcription");
  await video.update({
    meta: {
      ...video.meta,
      transcript: {
        ...video.meta.transcript,
        inProgress: true,
        inProgressDate: new Date(),
        error: null,
      },
    },
  });
  queue.add(
    "process-voice-to-text",
    {
      browserLanguage: getBrowserLanguageFromRequest(req),
      appLanguage: getTranscriptAppLanguage(req, point),
      videoId: video.id,
      type: "create-video-transcript",
    },
    "high",
  );
  return true;
}
