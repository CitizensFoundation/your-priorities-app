import {
  type Delivery,
  address,
  content,
  notificationTarget,
  recipientDiscussion,
} from "./delivery.js";
import {
  filterNotificationForDelivery,
  isPublished,
} from "./deliveryFilter.js";
import type { EmailJob } from "../../workers/jobTypes.js";
import queue from "../../workers/queue.cjs";
import log from "../../../utils/loggerTs.js";

export async function filteredDelivery(
  delivery: Delivery,
  template: string,
  subject: EmailJob["subject"],
) {
  const { user, activity, notification } = delivery;
  if (!user) throw new Error("Missing notification recipient");
  const target = notificationTarget(notification.type, activity);
  const discussion = target && (await recipientDiscussion(target, user.id));
  if (target && !discussion) return;
  const group = discussion?.group ?? activity.Point?.Group ?? delivery.group;
  const setting = Object.entries(user.notifications_settings ?? {}).find(
    ([key]) => key === notification.from_notification_setting,
  )?.[1];
  const { default: redis } = await import("../../utils/redisConnection.js");
  await filterNotificationForDelivery(
    {
      ...address({ ...delivery, ...discussion }),
      ...content(delivery),
      group: group ? { id: group.id, name: group.name } : null,
      template,
      subject,
    },
    setting,
    async () => (group ? group.hasGroupAdmins([user.id]) : false),
    {
      redis,
      send: (job) => {
        if (
          notification.type === "notification.post.new" &&
          activity.Post?.status_changed_at
        ) {
          // Keep the retry key after completion without retaining the email body.
          const jobId = `approval-email-${notification.id}`;
          return queue.enqueue("send-one-email", job, "medium", {
            jobId,
            deduplication: { id: jobId, ttl: 7 * 24 * 60 * 60 * 1000 },
          });
        }
        queue.add("send-one-email", job, "medium");
      },
      warn: (message, details) => log.warn(message, details),
    },
  );
}

export async function deliverPostNotification(delivery: Delivery) {
  const { activity, notification } = delivery;
  if (!isPublished(activity.Post)) return;
  const translateToken =
    notification.type === "notification.post.new"
      ? "notification.email.postNew"
      : activity.type.includes("activity.post.endorsement")
        ? "notification.email.postEndorsement"
        : "notification.email.postOpposition";
  return filteredDelivery(delivery, "post_activity", {
    translateToken,
    contentName: activity.Post.name,
  });
}
