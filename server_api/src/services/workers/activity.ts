import models from "../../models/index.cjs";
import type { AcActivity } from "../../models/instances.js";
import type { NotificationRecipient } from "../models/activityTypes.js";
import { completed } from "../../utils/callback.js";
import { worker } from "./handler.js";
import { recordEvent } from "../engine/recommendations/events_manager.js";
import { generatePostNotification } from "../engine/notifications/generate_post_notifications.js";
import { generatePointNotification } from "../engine/notifications/generate_point_notifications.js";
import { generatePostStatusChangeNotification } from "../engine/notifications/generate_post_status_change_notifications.js";

function recipient(value: unknown): NotificationRecipient {
  if (value == null) return { id: null };
  if (typeof value === "object" && "id" in value) {
    const last = "last_login_at" in value ? value.last_login_at : undefined;
    return {
      id: value.id == null ? null : Number(value.id),
      last_login_at:
        typeof last === "string" || last instanceof Date
          ? new Date(last)
          : undefined,
    };
  }
  return { id: Number(value) };
}

async function notify(activity: AcActivity) {
  const actor = activity.actor;
  const priority = (user: unknown, type: string, weight = 100) =>
    completed((done) =>
      models.AcNotification.createNotificationFromActivity(
        recipient(user),
        activity,
        type,
        "priority",
        weight,
        done,
      ),
    );
  switch (activity.type) {
    case "activity.user.invite":
      return priority(actor?.user_id, "notification.user.invite", 70);
    case "activity.password.recovery":
      return priority(actor?.user, "notification.password.recovery");
    case "activity.password.changed":
      return priority(actor?.user, "notification.password.changed");
    case "activity.system.generalUserNotification":
      return priority(actor?.userId, "notification.generalUserNotification");
    case "activity.bulk.status.update":
      return priority(actor?.user, "notification.bulk.status.update");
    case "activity.report.content":
      return completed((done) =>
        models.AcNotification.createReportNotifications(
          recipient(actor?.user),
          activity,
          done,
        ),
      );
    case "activity.post.new":
    case "activity.post.opposition.new":
    case "activity.post.endorsement.new":
      return generatePostNotification(activity);
    case "activity.point.new":
    case "activity.point.helpful.new":
    case "activity.point.unhelpful.new":
    case "activity.point.newsStory.new":
    case "activity.point.comment.new":
      return generatePointNotification(activity);
    case "activity.post.status.change":
      return generatePostStatusChangeNotification(activity);
  }
}

export default worker<"process-activity">(async ({ id }) => {
  const activity = await models.AcActivity.findByPk(id, {
    include: [
      {
        model: models.User,
        attributes: [
          "id",
          "notifications_settings",
          "email",
          "name",
          "created_at",
        ],
        required: false,
      },
      { model: models.Domain, required: false },
      { model: models.Community, required: false },
      { model: models.Group, required: false },
      { model: models.Post.unscoped(), required: false },
      {
        model: models.Point,
        required: false,
        include: [{ model: models.Post, required: false }],
      },
    ],
  });
  if (!activity) throw new Error("Activity not found");
  await notify(activity);
  await recordEvent(activity);
});
