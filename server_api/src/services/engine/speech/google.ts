import { randomUUID } from "node:crypto";
import { type FlacSource, withFlacFile } from "./flac.js";
import { hasSpeechToTextSupport } from "../../../utils/speechToTextSupport.js";
import log from "../../../utils/loggerTs.js";

export interface SpeechResponse {
  results?: { alternatives?: { transcript?: string | null }[] | null }[] | null;
}
export type Recognize = (
  source: FlacSource,
  languageCode: string,
) => Promise<SpeechResponse>;

export function configuredSpeech(): Recognize | undefined {
  const bucket = process.env.GOOGLE_TRANSCODING_FLAC_BUCKET;
  const json = process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  if (!hasSpeechToTextSupport() || !json || !bucket) return;
  return async (source, languageCode) => {
    const { Storage } = await import("@google-cloud/storage");
    const { SpeechClient } = await import("@google-cloud/speech");
    const config = {
      credentials: JSON.parse(json),
      projectId: process.env.GOOGLE_TRANSLATE_PROJECT_ID || undefined,
    };
    const storage = new Storage(config);
    const destination = randomUUID() + ".flac";
    const [cloudFile] = await withFlacFile(source, (file) =>
      storage.bucket(bucket).upload(file, { destination }),
    );
    try {
      const client = new SpeechClient(config);
      try {
        const [operation] = await client.longRunningRecognize({
          config: {
            encoding: "FLAC",
            sampleRateHertz: 44100,
            languageCode,
            enableWordTimeOffsets: true,
            enableAutomaticPunctuation: true,
            enableWordConfidence: true,
          },
          audio: { uri: `gs://${bucket}/${destination}` },
        });
        operation.backoffSettings.totalTimeoutMillis = 120000;
        const [result] = await operation.promise();
        return result;
      } finally {
        await client.close();
      }
    } finally {
      await cloudFile
        .delete({ ignoreNotFound: true })
        .catch(() => log.warn("Could not remove temporary speech object"));
    }
  };
}
