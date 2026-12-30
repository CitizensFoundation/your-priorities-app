import models from "../../models/index.cjs";
import type { Audio, Video } from "../../models/instances.js";
import type { MediaTranscript } from "../../models/media/types.js";
import { flacSource, FlacUnavailable } from "../engine/speech/flac.js";
import { configuredSpeech, type Recognize } from "../engine/speech/google.js";
import { speechLanguage } from "../engine/speech/language.js";
import { worker, unknownJob } from "./handler.js";
import queue from "./queue.cjs";
import type { TranscriptJob } from "./jobTypes.js";

function loadMedia(job: TranscriptJob) {
  switch (job.type) {
    case "create-video-transcript":
      return models.Video.findByPk(job.videoId);
    case "create-audio-transcript":
      return models.Audio.findByPk(job.audioId);
    default:
      return unknownJob(job);
  }
}
async function save(media: Audio | Video, transcript: MediaTranscript) {
  media.meta = { fileKey: "", ...media.meta, transcript };
  await media.save({ fields: ["meta"] });
}

export function transcriptWorker(
  recognition: () => Recognize | undefined = configuredSpeech,
) {
  return worker<"process-voice-to-text">(async (job) => {
    const media = await loadMedia(job);
    if (!media) throw new Error("Missing media for transcript");
    const started = {
      inProgressDate: new Date(),
      inProgress: true,
      error: null,
    };
    await save(media, started);
    const finish = (result: MediaTranscript) =>
      save(media, { ...started, ...result, inProgress: false });
    const recognize = recognition();
    if (!recognize)
      return finish({ error: "Speech-to-text is not configured" });
    const language = speechLanguage(job);
    if (!language) return finish({ error: "Can't find languages" });
    let response;
    try {
      response = await recognize(flacSource(media), language);
    } catch (error) {
      if (error instanceof FlacUnavailable) {
        const retries = job.transcriptRetryCount ?? 0;
        if (retries >= 6) return finish({ error: "Found no audio file" });
        queue.add(
          "process-voice-to-text",
          { ...job, transcriptRetryCount: retries + 1 },
          "medium",
          { delay: Math.min((retries + 1) * 10000, 60000) },
        );
        return;
      }
      return finish({ error: "Speech recognition failed" });
    }
    const text = response.results
      ?.map((item) => item.alternatives?.[0]?.transcript)
      .filter(Boolean)
      .join("\n");
    return finish({
      googleSpeechResponse: response,
      language,
      ...(text ? { text } : { error: "Found no text" }),
    });
  });
}
export default transcriptWorker();
