import { worker, unknownJob } from "./handler.js";
import { estimateToxicity } from "../engine/moderation/toxicity_analysis.js";
import { reviewMedia } from "../engine/moderation/image_labeling/ImageLabelingBase.js";
import { performManyModerationActions } from "../engine/moderation/process_moderation_items.js";

export default worker<"process-moderation">(async (job) => {
  switch (job.type) {
    case "estimate-post-toxicity":
    case "estimate-point-toxicity":
    case "estimate-collection-toxicity":
      return estimateToxicity(job);
    case "post-review-and-annotate-images":
    case "point-review-and-annotate-images":
    case "collection-review-and-annotate-images":
      return reviewMedia(job);
    case "perform-many-moderation-actions":
      await performManyModerationActions(job);
      return;
    default:
      return unknownJob(job);
  }
});
