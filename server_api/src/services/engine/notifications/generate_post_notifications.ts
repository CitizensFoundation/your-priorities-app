import type { AcActivity } from "../../../models/instances.js";
import models from "../../../models/index.cjs";
import { Recipients, groupVotes, subscribed } from "./notifications_utils.js";

export async function generatePostNotification(activity: AcActivity) {
  if (activity.type === "activity.post.new")
    return new Recipients(activity, "notification.post.new").addMembers();
  if (
    !activity.post_id ||
    activity.Community?.configuration?.muteNotificationsForEndorsements
  )
    return;
  const post = await models.Post.findByPk(activity.post_id, {
    attributes: ["id"],
    include: [subscribed("my_posts_endorsements")],
  });
  if (post?.User) await groupVotes(activity, post.User, "post");
}
