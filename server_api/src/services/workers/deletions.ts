import models from "../../models/index.cjs";
import { withStableContent } from "../../utils/contentSelection.js";
import { anonymousSystemUser } from "../utils/get_anonymous_system_user.js";
import { ContentDeletion } from "../engine/content/deleteContent.js";
import { ContributionDeletion } from "../engine/content/deleteContributions.js";
import { removeMembers } from "../engine/content/removeMembers.js";
import { completionNotice } from "../engine/content/notices.js";
import { targetId, type Scope } from "../engine/content/target.js";
import { worker, unknownJob } from "./handler.js";
import type { DeletionJob } from "./jobTypes.js";
import queue from "./queue.cjs";

function noticeScope(job: DeletionJob): Scope | undefined {
  if (!job.useNotification) return;
  switch (job.type) {
    case "delete-post-content":
      return "Post";
    case "delete-group-content":
      return "Group";
    case "delete-community-content":
      return "Community";
  }
}

async function perform(job: DeletionJob) {
  const anonymous =
    job.type === "delete-user-content"
      ? await anonymousSystemUser()
      : undefined;
  return withStableContent(models, async (transaction) => {
    const content = new ContentDeletion(transaction);
    switch (job.type) {
      case "delete-point-content":
      case "delete-point-activities":
        await content.point(job);
        break;
      case "delete-post-content":
      case "delete-post-activities":
        await content.post(job);
        break;
      case "delete-group-content":
        await content.group(
          targetId(job.groupId, "groupId"),
          job.resetCounters,
        );
        break;
      case "delete-community-content":
        await content.community(job);
        break;
      case "delete-user-content":
        if (!anonymous) throw new Error("Missing anonymous user");
        await new ContributionDeletion(transaction, [
          targetId(job.userId, "userId"),
        ]).account(anonymous.id);
        break;
      case "delete-user-endorsements":
        await new ContributionDeletion(transaction, [
          targetId(job.userId, "userId"),
        ]).endorsements();
        break;
      case "move-user-endorsements":
        await models.Endorsement.update(
          { user_id: targetId(job.toUserId, "toUserId") },
          {
            where: { user_id: targetId(job.fromUserId, "fromUserId") },
            transaction,
          },
        );
        break;
      case "delete-group-user-content":
      case "delete-community-user-content":
      case "delete-domain-user-content":
      case "remove-many-group-admins":
      case "remove-many-group-promoters":
      case "remove-many-group-users":
      case "remove-many-group-users-and-delete-content":
      case "remove-many-community-admins":
      case "remove-many-community-promoters":
      case "remove-many-community-users":
      case "remove-many-community-users-and-delete-content":
      case "remove-many-domain-admins":
      case "remove-many-domain-users":
      case "remove-many-domain-users-and-delete-content":
        await removeMembers(job, transaction);
        break;
      default:
        return unknownJob(job);
    }
    return content.updates;
  });
}

export default worker<"process-deletion">(async (job) => {
  const scope = noticeScope(job);
  let updates;
  try {
    updates = await perform(job);
  } catch (error) {
    if (scope)
      await completionNotice(job, scope, "delete", true).catch(() => undefined);
    throw error;
  }
  for (const update of updates)
    queue.add("process-similarities", update, "low", { delay: 10000 });
  if (scope) await completionNotice(job, scope, "delete", false);
});
