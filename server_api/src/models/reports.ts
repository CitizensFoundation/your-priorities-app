import type { YpRequest } from "../httpTypes.js";
import queue from "../services/workers/queue.cjs";
import type { ModerationJob } from "../services/workers/jobTypes.js";
import type { ModeratedData } from "./documents.js";

interface Reportable {
  data: ModeratedData | null;
  changed(field: "data", value: true): unknown;
}

export function setupModerationData(this: Reportable) {
  this.data ??= {};
  this.data.moderation ??= {};
  this.changed("data", true);
}

export function recordReport(
  record: Reportable,
  req: Pick<YpRequest, "user"> | null,
  source: string,
  review: ModerationJob,
) {
  setupModerationData.call(record);
  const moderation = record.data!.moderation!;
  if (
    !moderation.lastReportedBy &&
    (source === "user" || source === "fromUser") &&
    !moderation.toxicityScore
  ) {
    queue.add("process-moderation", review, "high");
  }
  moderation.lastReportedBy = [
    {
      date: new Date(),
      source,
      userId: req?.user?.id ?? null,
      userEmail: req?.user ? req.user.email : "anonymous",
    },
    ...(moderation.lastReportedBy ?? []),
  ];
}
