import { Op } from "sequelize";
import type { AcActivity } from "../../../models/instances.js";
import models from "../../../models/index.cjs";
import { canNotifyPoint } from "./deliveryFilter.js";
import { recipientDiscussion } from "./delivery.js";
import { Recipients, groupVotes, subscribed } from "./notifications_utils.js";

async function addAuthors(recipients: Recipients, postId: number) {
  // Apply the cap to the highest-scoring contributions first, then check
  // author preferences. A muted author does not expand the search window.
  const order = models.sequelize.literal(
    "(counter_quality_up-counter_quality_down) desc",
  );
  const limit = Number.parseInt(
    process.env.POINT_NOTIFICATIONS_USERS_LIMIT ?? "250",
  );
  const top = await models.Point.findAll({
    where: { post_id: postId, status: "published" },
    attributes: ["id"],
    order: [order, ["id", "asc"]],
    limit: Number.isFinite(limit) && limit >= 0 ? limit : 250,
  });
  if (!top.length) return;
  const points = await models.Point.findAll({
    where: { id: { [Op.in]: top.map((point) => point.id) } },
    attributes: ["id"],
    include: [subscribed("my_points")],
    order: [order, ["id", "asc"]],
  });
  recipients.add(
    points.map((point) => point.User),
    "my_points",
  );
}

export async function generatePointNotification(activity: AcActivity) {
  if (!canNotifyPoint(activity)) return;
  if (
    activity.type === "activity.point.helpful.new" ||
    activity.type === "activity.point.unhelpful.new"
  ) {
    if (!activity.point_id) return;
    const point = await models.Point.findByPk(activity.point_id, {
      attributes: ["id", "post_id"],
      include: [subscribed("my_points_endorsements")],
    });
    if (
      point?.post_id &&
      point.User &&
      (await recipientDiscussion({ postId: point.post_id }, point.User.id))
    )
      await groupVotes(activity, point.User, "point");
    return;
  }
  const type =
    activity.type === "activity.point.newsStory.new"
      ? "notification.point.newsStory"
      : activity.type === "activity.point.comment.new"
        ? "notification.point.comment"
        : "notification.point.new";
  const recipients = new Recipients(activity, type);
  const bulk = activity.sub_type === "bulkOperation";
  if (bulk && activity.context?.silentMode === true) return;
  if (activity.post_id) {
    const post = await models.Post.findByPk(activity.post_id, {
      attributes: ["id"],
      include: [subscribed("my_posts")],
    });
    recipients.add([post?.User], "my_posts");
    if (!bulk) await addAuthors(recipients, activity.post_id);
  }
  await recipients.notify({ includeMembers: !bulk });
}
