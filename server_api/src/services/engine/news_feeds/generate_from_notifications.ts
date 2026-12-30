import models from "../../../models/index.cjs";
import type {
  AcActivity,
  AcNotification,
  Post,
} from "../../../models/instances.js";
import {
  getRecommendationFor,
  reportRecommendationError,
} from "../recommendations/client.js";
import { directNotification, type Scope } from "./news_feeds_utils.js";

type FeedActivity = Pick<
  AcActivity,
  | "id"
  | "type"
  | "created_at"
  | "user_id"
  | "domain_id"
  | "community_id"
  | "group_id"
  | "post_id"
> & { Post?: Pick<Post, "id" | "user_id"> | null };
type FeedNotification = Pick<AcNotification, "id" | "user_id"> & {
  AcActivities?: FeedActivity[];
};

async function includeDirectly(activity: FeedActivity, userId: number) {
  if (
    activity.user_id === userId ||
    activity.type === "activity.post.new" ||
    activity.Post?.user_id === userId
  )
    return true;
  if (
    activity.user_id &&
    (await models.AcFollowing.findOne({
      attributes: ["id"],
      where: { user_id: userId, OtherUserId: activity.user_id },
    }))
  )
    return true;
  return (
    !!activity.Post &&
    !!(await models.Endorsement.findOne({
      attributes: ["id"],
      where: { user_id: userId, post_id: activity.Post.id },
    }))
  );
}

const recommended = "newsFeed.from.notification.recommendation";

async function recommendationScope(activity: FeedActivity, userId: number) {
  if (!activity.post_id) return null;
  const keys = ["domain_id", "community_id", "group_id"] as const;
  for (const key of keys) {
    const id = activity[key];
    if (!id) continue;
    const collection: Scope = { [key]: id };
    const previous = await models.AcNewsFeedItem.findOne({
      attributes: ["latest_activity_at"],
      where: { ...collection, type: recommended },
      order: [["latest_activity_at", "desc"]],
    });
    try {
      const ids = await getRecommendationFor(userId, collection, {
        ...(key === "domain_id" && { limit: 15 }),
        after: previous?.latest_activity_at.toISOString() ?? null,
      });
      if (ids.includes(activity.post_id)) return collection;
    } catch (error) {
      reportRecommendationError(error);
    }
  }
  return null;
}

export async function generateFromNotification(notification: FeedNotification) {
  const activity = notification.AcActivities?.at(-1);
  const userId = notification.user_id;
  if (!activity || !userId) return;
  const existing = await models.AcNewsFeedItem.findOne({
    where: { user_id: userId, ac_notification_id: notification.id },
  });
  if (existing) {
    await existing.update({ latest_activity_at: activity.created_at });
    return;
  }

  const direct = await includeDirectly(activity, userId);
  const selection = direct ? null : await recommendationScope(activity, userId);
  if (!direct && !selection) return;

  await models.sequelize.transaction(async (transaction) => {
    // A move can commit after loading the notification. Lock the post
    // before the activity so we also take its foreign key in move order.
    const lock = { transaction, lock: transaction.LOCK.SHARE };
    if (activity.post_id) {
      const post = await models.Post.unscoped().findByPk(activity.post_id, {
        ...lock,
        attributes: ["deleted"],
      });
      if (!post || post.deleted) return;
    }
    const location = await models.AcActivity.findOne({
      ...lock,
      where: { id: activity.id, post_id: activity.post_id, ...selection },
      attributes: ["domain_id", "community_id", "group_id", "post_id"],
      raw: true,
    });
    if (!location) return;
    const scope = selection ?? location;
    const type = direct ? directNotification : recommended;
    // A temporary dynamic selection cannot replace an explicit notification.
    // Serialize concurrent deliveries for one recipient.
    await models.User.findByPk(userId, {
      attributes: ["id"],
      transaction,
      lock: transaction.LOCK.NO_KEY_UPDATE,
    });
    const where = { user_id: userId, ac_activity_id: activity.id };
    if (
      await models.AcNewsFeedItem.findOne({
        attributes: ["id"],
        where: { ...where, type },
        transaction,
      })
    )
      return;
    await models.AcNewsFeedItem.create(
      {
        ...where,
        ...scope,
        ac_notification_id: notification.id,
        latest_activity_at: activity.created_at,
        type,
      },
      { transaction },
    );
  });
}
