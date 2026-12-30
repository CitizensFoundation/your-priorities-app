import models from "../../../models/index.cjs";
import type { DbId } from "../../../models/methods.js";
import { replyGroup } from "../../../utils/contentSelection.js";
import { adjustContent } from "../../../models/collectionCounters.js";
import { lockGroupCounters } from "./membershipCounters.js";

export function removePost(id: DbId) {
  return models.sequelize.transaction(async (transaction) => {
    // Point insertion and removal also lock the parent before changing
    // replies. Count only the replies that will leave the visible group.
    const post = await models.Post.findByPk(id, {
      attributes: ["id", "name", "group_id"],
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!post) return;
    await post.update({ deleted: true }, { transaction });
    if (post.group_id) {
      // Reply moderation can change visibility without editing the post.
      // Wait for its group recount before deciding how much to subtract.
      await models.Group.findByPk(post.group_id, {
        attributes: ["id"],
        lock: transaction.LOCK.NO_KEY_UPDATE,
        transaction,
        rejectOnEmpty: true,
      });
      const points = await models.Point.count({
        where: { post_id: post.id, ...replyGroup(post.group_id) },
        transaction,
      });
      await adjustContent(
        models,
        [{ groupId: post.group_id, posts: -1, points: -points }],
        transaction,
      );
    }
    return post;
  });
}

export function removePoint(id: DbId) {
  return models.sequelize.transaction(async (transaction) => {
    const parent = await models.Point.findByPk(id, {
      attributes: ["post_id"],
      transaction,
    });
    if (!parent) return;
    // A move takes the post before the point. Recheck the parent link
    // and read the current group only after obtaining those locks.
    const options = { transaction, lock: transaction.LOCK.UPDATE };
    const post = parent.post_id
      ? await models.Post.unscoped().findByPk(parent.post_id, {
          ...options,
          attributes: [
            "id",
            "group_id",
            "status",
            "deleted",
            "counter_points",
            "content_type",
            "status_changed_at",
          ],
        })
      : null;
    const point = await models.Point.findOne({
      ...options,
      where: { id, post_id: parent.post_id },
      attributes: ["id", "group_id", "value"],
    });
    if (!point) return;
    await point.update({ deleted: true }, { transaction });
    // Deletion of a parent already removed its replies from the counts.
    if (parent.post_id && (!post || post.deleted)) return point;
    const pending =
      post?.status === "blocked" &&
      post.content_type === models.Post.CONTENT_IDEA &&
      !post.status_changed_at &&
      point.value === 1;
    if (post && post.status !== "published" && !pending) return point;
    if (post && (point.value === 1 || point.value === -1))
      await post.update(
        { counter_points: Math.max(0, (post.counter_points ?? 0) - 1) },
        { transaction },
      );
    const groupId = point.group_id ?? post?.group_id;
    if (!groupId || (post && groupId !== post.group_id)) return point;
    if (pending) {
      // An approved initial point can still count while its idea awaits
      // review. Recount under the group lock instead of assuming every
      // reply to a blocked post contributed to the collection.
      const counters = await lockGroupCounters([groupId], transaction);
      await counters.refreshContent();
    } else await adjustContent(models, [{ groupId, points: -1 }], transaction);
    return point;
  });
}
