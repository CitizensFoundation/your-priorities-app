import { anonymize } from "../engine/content/anonymize.js";
import { notifyAuthors, completionNotice } from "../engine/content/notices.js";
import { anonymousSystemUser } from "../utils/get_anonymous_system_user.js";
import { worker } from "./handler.js";

const scopes = {
  "anonymize-post-content": "Post",
  "anonymize-group-content": "Group",
  "anonymize-community-content": "Community",
} as const;
export default worker<"process-anonymization">(async (job) => {
  if (job.type === "notify-community-users")
    return notifyAuthors(job, "Community");
  if (job.type === "notify-group-users") return notifyAuthors(job, "Group");
  const scope =
    job.type === "anonymize-post-content" ||
    job.type === "anonymize-group-content" ||
    job.type === "anonymize-community-content"
      ? scopes[job.type]
      : undefined;
  const anonymous = await anonymousSystemUser();
  try {
    await anonymize(job, anonymous.id);
  } catch (error) {
    if (scope && !job.skipNotification)
      await completionNotice(job, scope, "anonymize", true).catch(
        () => undefined,
      );
    throw error;
  }
  if (scope && !job.skipNotification)
    await completionNotice(job, scope, "anonymize", false);
});
