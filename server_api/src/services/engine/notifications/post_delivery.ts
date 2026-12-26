import { type Delivery, address, content } from "./delivery.js";
import { filterNotificationForDelivery } from "./deliveryFilter.js";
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
  const group = activity.Point?.Group ?? delivery.group;
  const setting = Object.entries(user.notifications_settings ?? {}).find(
    ([key]) => key === notification.from_notification_setting,
  )?.[1];
  const { default: redis } = await import("../../utils/redisConnection.js");
  await filterNotificationForDelivery(
    {
      ...address(delivery),
      ...content(delivery),
      group: group ? { id: group.id, name: group.name } : null,
      template,
      subject,
    },
    setting,
    async () => (group ? group.hasGroupAdmins([user.id]) : false),
    {
      redis,
      send: (job) => queue.add("send-one-email", job, "medium"),
      warn: (message, details) => log.warn(message, details),
    },
  );
}

export function deliverPostNotification(delivery: Delivery) {
  const { activity, notification } = delivery;
  if (!activity.Post)
    throw new Error("No public post found for notification delivery");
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
