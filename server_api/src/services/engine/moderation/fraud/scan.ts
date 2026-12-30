import models from "../../../../models/index.cjs";
import { compress } from "./compress.js";
import { fraudRows, ratingDimensions } from "./rows.js";
import { scanGroups } from "./scoring.js";
import type { Action } from "./types.js";

export async function scan(job: Action) {
  const items = await fraudRows(job.collectionType, job.communityId);
  const dimensions =
    job.collectionType === "ratings"
      ? await ratingDimensions(items)
      : undefined;
  const groups = scanGroups(
    items,
    job,
    dimensions,
    process.env.DEBUG_FRAUD_DETECTION_COUNT_ALL === "true",
  );
  await models.AcBackgroundJob.updateDataAsync(
    job.jobId,
    compress(groups, job.collectionType),
  );
  await models.AcBackgroundJob.updateProgressAsync(job.jobId, 100);
}
