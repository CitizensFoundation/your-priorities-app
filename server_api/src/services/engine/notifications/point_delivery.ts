import type { Delivery } from "./delivery.js";
import { hiddenPointGroup, canNotifyPoint } from "./deliveryFilter.js";
import { filteredDelivery } from "./post_delivery.js";

export function deliverPointNotification(delivery: Delivery) {
  const { activity, notification } = delivery;
  const point = activity.Point;
  if (!canNotifyPoint(activity)) return;
  const name = point?.Group?.name;
  const contentName =
    activity.Post?.name ??
    (name && name !== hiddenPointGroup
      ? name
      : (point?.Community?.name ?? point?.Domain?.name ?? ""));
  const send = (template: string, translateToken: string) =>
    filteredDelivery(delivery, template, { translateToken, contentName });
  switch (notification.type) {
    case "notification.point.new":
      return send("point_activity", "notification.email.newPointOnMyPoint");
    case "notification.point.newsStory":
      return send("point_news_story", "notification.email.newsStory");
    case "notification.point.comment":
      return send("point_comment", "notification.email.comment");
    case "notification.point.quality":
      return send(
        "point_activity",
        activity.type.includes("activity.point.helpful")
          ? "notification.email.pointHelpful"
          : "notification.email.pointUnhelpful",
      );
    default:
      throw new Error("Unexpected point notification");
  }
}
