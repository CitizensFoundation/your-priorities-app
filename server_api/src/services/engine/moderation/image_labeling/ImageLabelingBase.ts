import shuffle from "lodash/shuffle.js";
import { completed } from "../../../../utils/callback.js";
import type { ModerationJob } from "../../../workers/jobTypes.js";
import { reviewTarget, type ReviewTarget } from "./targets.js";
import { verdict, annotateUrl, withVision, type Annotate } from "./vision.js";

type Video = ReviewTarget["videos"][number];
type Image = ReviewTarget["images"][number];

function imageUrl(image: Image) {
  try {
    const formats: unknown = JSON.parse(image.formats ?? "[]");
    const last = Array.isArray(formats) ? formats.at(-1) : undefined;
    if (typeof last === "string") return last;
  } catch {
    /* A malformed legacy format should not stop the other images. */
  }
}

class MediaReviewer {
  private level = 0;
  constructor(
    private readonly target: ReviewTarget,
    private readonly annotate: Annotate,
  ) {}
  private async inspect(image: Image, video?: Video) {
    const { record } = this.target;
    const mediaType = video ? ("Video" as const) : ("Image" as const);
    const mediaId = image.id;
    const reviewed = record.data?.moderation?.imageReviews ?? [];
    if (
      reviewed.some(
        (row) => row.mediaType === mediaType && row.mediaId === mediaId,
      )
    )
      return;
    const url = imageUrl(image);
    if (!url) return;
    const result = await annotateUrl(url, this.annotate);
    if (!result) return;
    const labels = { ...result.labelAnnotations, mediaId, mediaType };
    const review = { ...result.safeSearchAnnotation, mediaId, mediaType };
    await record.reload();
    const moderation = record.data?.moderation;
    const previous = record.data?.labels;
    record.data = {
      ...record.data,
      moderation: {
        ...moderation,
        imageReviews: [...(moderation?.imageReviews ?? []), review],
      },
      labels: { ...previous, images: [...(previous?.images ?? []), labels] },
    };
    await record.save({ fields: ["data"] });
    if (video) {
      video.meta = {
        fileKey: "",
        ...video.meta,
        moderation: { ...video.meta?.moderation, imageReviews: review },
        imageLabels: labels,
      };
      await video.save({ fields: ["meta"] });
    }
    this.level = Math.max(this.level, verdict(review));
  }
  async run() {
    const { record, images, videos } = this.target;
    for (const image of images) await this.inspect(image);
    for (const video of videos) {
      if (video.meta?.moderation?.imageReviews) continue;
      for (const image of shuffle(video.VideoImages ?? []).slice(0, 3))
        await this.inspect(image, video);
    }
    if (!this.level) return;
    const options = { disableNotification: this.level !== 2 };
    await completed((done) => {
      if ("post_status_change_id" in record)
        record.report(options, "visionAPI", record.Post, done);
      else record.report(options, "visionAPI", done);
    });
  }
}

export async function reviewMedia(job: ModerationJob, annotate?: Annotate) {
  const review = async (analyze: Annotate) => {
    const target = await reviewTarget(job);
    if (target) await new MediaReviewer(target, analyze).run();
  };
  if (annotate) return review(annotate);
  await withVision(review);
}
