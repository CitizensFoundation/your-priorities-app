import {
  renderEmail,
  validRecipient,
} from "../engine/notifications/emails_utils.js";
import {
  configuredTransport,
  type MailTransport,
} from "../engine/notifications/mailTransport.js";
import log from "../../utils/loggerTs.js";
import { worker } from "./handler.js";
import type { EmailJob } from "./jobTypes.js";

// A serialized body can outlive a moderation decision. Reload through
// the published scopes, including the parent of a reply on an older job.
async function canSendContent({
  post,
  point,
  group,
  isReportingContent,
  activity,
  template,
  user,
}: EmailJob) {
  if (isReportingContent) return true;
  // Older status jobs carry only the template, without an activity.
  const checkPostAccess =
    template === "post_status_change" ||
    activity?.type === "activity.post.status.change" ||
    activity?.type === "activity.post.new" ||
    (!activity && template === "post_activity");
  if (!point && !post) return !checkPostAccess;
  const { pointDiscussion, recipientDiscussion } =
    await import("../engine/notifications/delivery.js");
  if (checkPostAccess) {
    return (
      !!post && !!(await recipientDiscussion({ postId: post.id }, user.id))
    );
  }
  const { default: models } = await import("../../models/index.cjs");
  if (!point)
    return (
      !!post && !!(await models.Post.findByPk(post.id, { attributes: ["id"] }))
    );
  const current = await models.Point.findByPk(point.id, {
    attributes: ["id", "post_id", "group_id"],
  });
  // Do not send a stale serialized parent after a reply was reassigned.
  if (
    !current ||
    (post && current.post_id !== post.id) ||
    (point.Post && current.post_id !== point.Post.id)
  )
    return false;
  const target = pointDiscussion(current, group?.id);
  return !target || !!(await recipientDiscussion(target, user.id));
}

export function emailWorker(
  transport: () => MailTransport | undefined = configuredTransport,
) {
  return worker<"send-one-email">(async (job) => {
    if (!validRecipient(job.user?.email)) return;
    const message = await renderEmail(job);
    if (!(await canSendContent(job))) return;
    const sender = transport();
    if (!sender) {
      log.warn("Email worker has no configured transport", {
        userId: job.user.id,
      });
      return;
    }
    try {
      await sender.sendMail(message);
    } catch (error) {
      if (process.env.AIRBRAKE_PROJECT_ID) {
        const { default: airbrake } = await import("../utils/airbrake.js");
        void airbrake
          ?.notify(
            error instanceof Error ? error : new Error("Email delivery failed"),
          )
          .catch((err: unknown) =>
            log.error("Airbrake notification failed", { err }),
          );
      }
      throw error;
    }
  });
}
export default emailWorker();
