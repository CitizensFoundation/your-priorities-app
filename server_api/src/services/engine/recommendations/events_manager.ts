import models from "../../../models/index.cjs";
import type { AcActivity } from "../../../models/instances.js";
import type { Done } from "../../../models/methods.js";
import { eventsEnabled, sendActions } from "./client.js";

interface Source {
  user_agent: string;
  ip_address: string;
}
type Action =
  | "new-post"
  | "new-point"
  | "new-point-comment"
  | "endorse"
  | "oppose"
  | "point-helpful"
  | "point-unhelpful";

async function actionSource(
  type: "Rating" | "Endorsement" | "PointQuality",
  id: unknown,
) {
  if (typeof id !== "number" && typeof id !== "string") return null;
  const query = { attributes: ["id", "user_agent", "ip_address"] as const };
  switch (type) {
    case "Rating":
      return models.Rating.findByPk(id, query);
    case "Endorsement":
      return models.Endorsement.findByPk(id, query);
    case "PointQuality":
      return models.PointQuality.findByPk(id, query);
  }
}

export async function recordEvent(activity: AcActivity) {
  if (!eventsEnabled()) return;
  const { Post, Point, object, type, user_id: userId } = activity;
  const postId = Post?.id ?? Point?.Post?.id;
  if (!postId) return;
  const send = (source: Source | null | undefined, action: Action) => {
    if (!source) return;
    return sendActions("addPostAction", {
      user_agent: source.user_agent,
      ipAddress: source.ip_address,
      postId,
      userId,
      date: activity.created_at.toISOString(),
      action,
      esId: [postId, userId, action].join("-"),
    });
  };
  switch (type) {
    case "activity.post.endorsement.new":
    case "activity.post.endorsement.copied":
    case "activity.post.opposition.new":
    case "activity.post.opposition.copied":
      return send(
        await actionSource("Endorsement", object?.endorsementId),
        type.includes(".opposition.") ? "oppose" : "endorse",
      );
    case "activity.post.rating.new":
    case "activity.post.rating.copied":
      return send(await actionSource("Rating", object?.ratingId), "endorse");
    case "activity.post.new":
      return send(Post, "new-post");
    case "activity.point.new":
    case "activity.point.copied":
      return send(
        Point,
        Point?.value === 0 ? "new-point-comment" : "new-point",
      );
    case "activity.point.helpful.new":
    case "activity.point.helpful.copied":
    case "activity.point.unhelpful.new":
    case "activity.point.unhelpful.copied":
      return send(
        await actionSource("PointQuality", object?.pointQualityId),
        type.includes("unhelpful") ? "point-unhelpful" : "point-helpful",
      );
  }
}

export function generateRecommendationEvent(activity: AcActivity, done: Done) {
  recordEvent(activity).then(() => done(), done);
}
