import { processBulkStatusUpdate } from "./bulk_status_update.js";
import models from "../../models/index.cjs";
import {
  loadDelivery,
  recipientDiscussion,
  address,
  content,
  text,
  type Delivery,
} from "../engine/notifications/delivery.js";
import { isPublished } from "../engine/notifications/deliveryFilter.js";
import { deliverPointNotification } from "../engine/notifications/point_delivery.js";
import { deliverPostNotification } from "../engine/notifications/post_delivery.js";
import { processGeneralNotification } from "../engine/notifications/process_general_notifications.js";
import queue from "./queue.cjs";
import { worker } from "./handler.js";

function report(delivery: Delivery) {
  const { Point, Post } = delivery.activity;
  const info = Point ? Point.data?.moderation : Post?.data?.moderation;
  const score = info?.toxicityScore;
  const moderation = info
    ? {
        textUsedForScore: info.textUsedForScore,
        toxicityScorePercent:
          score != null ? Math.round(score * 100) + "%" : undefined,
      }
    : undefined;
  const source = info?.lastReportedBy?.[0]?.source;
  queue.add(
    "send-one-email",
    {
      ...address(delivery),
      ...content(delivery),
      source,
      moderation,
      subject: {
        translateToken: Point
          ? "notification.email.pointReport"
          : "notification.email.postReport",
      },
      template: Point ? "point_activity" : "post_activity",
      isReportingContent: true,
      isAutomated: !!source && source !== "user" && source !== "fromUser",
      isAutomatedVision: source === "visionAPI",
    },
    "critical",
  );
}

export default worker<"process-notification-delivery">(async (job) => {
  // Historically the HTTP endpoint sent a bulk id to this queue.
  // Never dispatch mail or modify posts for that legacy payload.
  if (!("id" in job))
    return processBulkStatusUpdate({ ...job, verifyMode: true });
  const delivery = await loadDelivery(job.id);
  const { notification, activity, group, community } = delivery;
  const target = address(delivery);
  const object = activity.object;
  const token = text(object?.token);
  switch (notification.type) {
    case "notification.user.invite": {
      if (target.community && process.env.DEFAULT_HOSTNAME)
        target.community.hostname = process.env.DEFAULT_HOSTNAME;
      queue.add(
        "send-one-email",
        {
          ...target,
          template: "user_invite",
          subject: {
            translateToken: "notification.email.user_invite",
            contentName: group?.name ?? community?.name,
          },
          sender_name: text(object?.sender_name),
          invite_link: text(object?.invite_link),
          token,
          group: group ? { id: group.id, name: group.name } : null,
        },
        "critical",
      );
      break;
    }
    case "notification.password.recovery":
      queue.add(
        "send-one-email",
        {
          ...target,
          subject: { translateToken: "notification.email.password_recovery" },
          template: "password_recovery",
          token,
        },
        "now",
      );
      break;
    case "notification.password.changed":
      if (token)
        queue.add(
          "send-one-email",
          {
            ...target,
            subject: { translateToken: "email.password_changed" },
            template: "password_changed",
            token,
          },
          "critical",
        );
      break;
    case "notification.report.content":
      return report(delivery);
    case "notification.post.status.change": {
      if (object?.bulkStatusUpdate || !isPublished(activity.Post)) return;
      const discussion = await recipientDiscussion(
        { postId: activity.Post.id },
        delivery.user?.id,
      );
      if (!discussion) return;
      const change = activity.PostStatusChange;
      if (!change) throw new Error("Missing post status change");
      queue.add(
        "send-one-email",
        {
          ...address({ ...delivery, ...discussion }),
          subject: {
            translateToken: "notification.post.statusChangeSubject",
            contentName: activity.Post.name,
          },
          template: "post_status_change",
          post: content(delivery).post,
          content: change.content || "",
          status_changed_to: change.status_changed_to,
        },
        "high",
      );
      break;
    }
    case "notification.bulk.status.update": {
      const id = object?.bulkStatusUpdateId;
      if (typeof id !== "number" && typeof id !== "string")
        throw new Error("Missing bulk status id");
      const update = await models.BulkStatusUpdate.scope("forSummary").findByPk(
        id,
        {
          rejectOnEmpty: true,
        },
      );
      queue.add(
        "send-one-email",
        {
          ...target,
          template: "bulk_status_update",
          subject: {
            translateToken: "notification.bulkStatusUpdate",
            contentName: object?.groupUpdate ? group?.name : community?.name,
          },
          bulkStatusUpdateId: id,
          emailHeader: update.config?.emailHeader ?? "",
          emailFooter: update.config?.emailFooter ?? "",
        },
        "high",
      );
      break;
    }
    case "notification.post.new":
    case "notification.post.endorsement":
      return deliverPostNotification(delivery);
    case "notification.point.new":
    case "notification.point.quality":
    case "notification.point.newsStory":
    case "notification.point.comment":
      return deliverPointNotification(delivery);
    case "notification.generalUserNotification":
      return processGeneralNotification(delivery);
  }
});
