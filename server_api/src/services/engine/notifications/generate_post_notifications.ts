import { col, Op, type Transaction, where } from "sequelize";
import type { AcActivity } from "../../../models/instances.js";
import models from "../../../models/index.cjs";
import log from "../../../utils/loggerTs.js";
import queue from "../../workers/queue.cjs";
import { isPublished } from "./deliveryFilter.js";
import { dispatchApprovalDeliveries } from "./approvalDispatch.js";
import { Recipients, groupVotes, subscribed } from "./notifications_utils.js";

const approvalRequest = "post-approval-request";

/** Moderation holds the post locks, so a delayed creation either already
 * exists or will see the publication after commit. Never replay analytics
 * for a creation that has already been recorded. */
export async function scheduleApprovalNotifications(
  ids: number[],
  transaction: Transaction,
) {
  if (!ids.length) return;
  const posts = await models.Post.unscoped().findAll({
    where: {
      id: ids,
      status: "blocked",
      deleted: false,
      status_changed_at: null,
      content_type: models.Post.CONTENT_IDEA,
    },
    attributes: ["id", "data"],
    include: [
      { model: models.Group, attributes: ["configuration"], required: true },
    ],
    transaction,
  });
  // Older submissions predate submittedBlocked. A later moderation block
  // is excluded by status_changed_at, just as in groupPostSelection.
  const pending = posts.flatMap((post) =>
    post.data?.submittedBlocked === true ||
    post.Group?.configuration?.allPostsBlockedByDefault === true
      ? [{ data: { type: approvalRequest, postId: post.id } }]
      : [],
  );
  if (!pending.length) return;
  const requests = await models.GeneralDataStore.bulkCreate(pending, {
    transaction,
  });
  transaction.afterCommit(async () => {
    try {
      await dispatchApprovalRequests(requests.map(({ id }) => id));
    } catch (error) {
      // Moderation already committed. The worker will resume the request.
      log.error("Approval notification scheduling deferred", { error });
    }
  });
}

// Keep the request until the recipient transaction takes over. If the
// creation worker stops after inserting its activity, the next pass finds
// that activity and never repeats its creation or analytics.
export async function dispatchApprovalRequests(requestIds?: number[]) {
  let cursor = 0;
  const limit = 100;
  for (;;) {
    const requests = await models.GeneralDataStore.findAll({
      attributes: ["id", "data"],
      where: {
        id: { [Op.gt]: cursor, ...(requestIds && { [Op.in]: requestIds }) },
        [Op.and]: where(
          col("data"),
          Op.contains,
          JSON.stringify({ type: approvalRequest }),
        ),
      },
      order: [["id", "asc"]],
      limit,
    });
    if (!requests.length) return;
    const pending = requests.map(({ id, data }) => {
      const postId = data?.postId;
      if (
        typeof postId !== "number" ||
        !Number.isSafeInteger(postId) ||
        postId < 1
      )
        throw new Error("Invalid post approval request " + id);
      return { id, postId };
    });
    const postIds = pending.map(({ postId }) => postId);
    const type = "activity.post.new";
    const posts = await models.Post.findAll({
      attributes: ["id", "user_id"],
      where: { id: postIds },
    });
    const current = new Map(posts.map((post) => [post.id, post]));
    const activities = await models.AcActivity.findAll({
      where: { type, post_id: postIds },
      attributes: ["id", "post_id"],
      order: [["id", "asc"]],
    });
    const existing = new Map(activities.map((row) => [row.post_id, row.id]));
    for (const request of pending) {
      const post = current.get(request.postId);
      if (!post) {
        await models.GeneralDataStore.destroy({ where: { id: request.id } });
        continue;
      }
      const id = existing.get(post.id);
      const options = { jobId: `approval-request-${request.id}` };
      if (id)
        await queue.enqueue(
          "process-activity",
          { id, postApproval: true },
          "high",
          options,
        );
      else
        await queue.enqueue(
          "delayed-job",
          {
            type: "create-priority-activity",
            workData: {
              type,
              postId: post.id,
              userId: post.user_id,
              access: models.AcActivity.ACCESS_PUBLIC,
            },
          },
          "high",
          options,
        );
    }
    if (requests.length < limit) return;
    cursor = requests[requests.length - 1].id;
  }
}

async function notifySubscribers(
  activity: AcActivity,
  transaction?: Transaction,
) {
  const recipients = new Recipients(activity, "notification.post.new");
  await recipients.notify({ includeMembers: true, transaction });
}

export async function generatePostNotification(activity: AcActivity) {
  if (!isPublished(activity.Post)) return;
  if (activity.type === "activity.post.new") {
    if (!activity.Post.status_changed_at) return notifySubscribers(activity);
    // The original activity job and first approval can both see a published
    // post. Serialize the check and the complete set of notification links.
    await models.sequelize.transaction(async (transaction) => {
      const locked = await models.AcActivity.findByPk(activity.id, {
        lock: transaction.LOCK.NO_KEY_UPDATE,
        transaction,
      });
      if (!locked?.post_id) return;
      const consumed = await models.GeneralDataStore.destroy({
        where: where(
          col("data"),
          Op.contains,
          JSON.stringify({
            type: approvalRequest,
            postId: locked.post_id,
          }),
        ),
        transaction,
      });
      // Only the first approval of a pending submission issues a request.
      // A late creation job must not announce a previously moderated post.
      if (!consumed) return;
      if (
        await locked.countAcActivities({
          // Dismissing a notice must not make a delayed job send it again.
          scope: false,
          where: { type: "notification.post.new" },
          transaction,
        })
      )
        return;
      // Publication, group ownership and subscriber access are checked
      // together after the activity lock, even for a delayed replay.
      await notifySubscribers(locked, transaction);
    });
    // A previous worker may have committed the links but stopped before
    // Redis accepted every job. Drain pending work even on a replay.
    return dispatchApprovalDeliveries(models, activity.id);
  }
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
