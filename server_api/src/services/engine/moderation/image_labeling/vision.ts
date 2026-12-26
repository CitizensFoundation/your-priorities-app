import axios from "axios";
import log from "../../../../utils/loggerTs.js";
import type { MediaReview } from "../../../../models/documents.js";

export interface ReviewResult {
  safeSearchAnnotation?: Omit<MediaReview, "mediaType" | "mediaId"> | null;
  labelAnnotations?: object[] | null;
  error?: { message?: string | null } | null;
}
export type Annotate = (content: Buffer) => Promise<ReviewResult>;

export function verdict(review: ReviewResult["safeSearchAnnotation"]) {
  if (!review) return 0;
  const { adult, violence, racy, medical, spoof } = review;
  if ([adult, violence, medical].includes("VERY_LIKELY")) return 2;
  if (
    [adult, violence, medical, racy].some(
      (value) => value === "LIKELY" || value === "VERY_LIKELY",
    ) ||
    spoof === "VERY_LIKELY"
  )
    return 1;
  return 0;
}

export async function downloadImage(url: string) {
  const source = new URL(url);
  if (!["http:", "https:"].includes(source.protocol))
    throw new Error("Unsupported image protocol");
  const response = await axios.get<Buffer>(source.href, {
    responseType: "arraybuffer",
    timeout: 20000,
    maxRedirects: 5,
    maxContentLength: 20 * 1024 * 1024,
  });
  const type = String(response.headers["content-type"] ?? "")
    .toLowerCase()
    .split(";")[0]
    .trim();
  const binaryImage =
    type === "application/octet-stream" &&
    /\.(gif|jpe?g|png|webp)$/i.test(source.pathname);
  if (type && !type.startsWith("image/") && !binaryImage)
    throw new Error("Unexpected image content type");
  if (!response.data.length) throw new Error("Empty image");
  return response.data;
}

export async function annotateUrl(url: string, annotate: Annotate) {
  let content: Buffer;
  try {
    content = await downloadImage(url);
  } catch {
    log.warn("Image unavailable for moderation");
    return;
  }
  const result = await annotate(content);
  if (!result.error) return result;
  log.warn("Image rejected by annotation service");
}

export async function withVision(run: (annotate: Annotate) => Promise<void>) {
  const json = process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  if (!json) return;
  const { ImageAnnotatorClient } = await import("@google-cloud/vision");
  const client = new ImageAnnotatorClient({
    credentials: JSON.parse(json),
    projectId: process.env.GOOGLE_TRANSLATE_PROJECT_ID || undefined,
  });
  try {
    await run(async (content) => {
      const [result] = await client.annotateImage({
        features: [
          { type: "LABEL_DETECTION" },
          { type: "SAFE_SEARCH_DETECTION" },
        ],
        image: { content },
      });
      return result;
    });
  } finally {
    await client.close();
  }
}
