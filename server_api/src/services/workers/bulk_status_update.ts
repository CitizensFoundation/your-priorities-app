import type { Editable } from "../../models/queries.js";
import { Op, type Transaction } from "sequelize";
import models from "../../models/index.cjs";
import { hasPendingBulkDispatches } from "../../models/bulk_status_update.js";
import type { Post } from "../../models/instances.js";
import log from "../../utils/loggerTs.js";
import {
  lockMoveLocation,
  lockMovePoints,
  PostMoves,
} from "../engine/posts/movePost.js";
import { planUpdates, type PlannedChange } from "../engine/posts/bulkPlan.js";
import { dispatchBulkActivities } from "../engine/posts/bulkDispatch.js";
import { worker } from "./handler.js";
import type { BulkStatusJob } from "./jobTypes.js";

async function updateStatus(
  post: Editable<Post, "id" | "official_status">,
  change: PlannedChange,
  userId: number,
  transaction: Transaction,
) {
  const different =
    change.status !== null && post.official_status !== change.status;
  if (!different && !change.message) return;
  const row = await models.PostStatusChange.create(
    {
      post_id: post.id,
      status_changed_to: different ? String(change.status) : null,
      content: change.message,
      user_id: userId,
      status: "active",
      user_agent: "Bulk Status Update",
      ip_address: "127.0.0.1",
    },
    { transaction },
  );
  if (different)
    await post.update({ official_status: change.status }, { transaction });
  return row.id;
}

async function lockTargets(
  plan: PlannedChange[],
  communityId: number,
  transaction: Transaction,
  verifyMode = false,
) {
  // Deletions lock posts before updating group counters. A shared group
  // lock acquired here first would block those recounts while we wait.
  const posts = await models.Post.findAll({
    attributes: ["id", "group_id", "category_id", "official_status"],
    where: { id: plan.map((change) => change.postId) },
    include: [
      {
        model: models.Group,
        attributes: [],
        required: true,
        where: { community_id: communityId },
      },
    ],
    order: [["id", "asc"]],
    lock: { level: transaction.LOCK.UPDATE, of: models.Post },
    transaction,
  });
  const byId = new Map(posts.map((post) => [post.id, post]));
  const moves = plan.filter((change) => change.destination !== change.groupId);
  const applyingMoves = !verifyMode && moves.length > 0;
  if (applyingMoves)
    await lockMovePoints(
      moves.map(({ postId }) => postId).filter((id) => byId.has(id)),
      transaction,
    );

  const groupIds = new Set(
    plan.flatMap(({ groupId, destination }) => [groupId, destination]),
  );
  const groups = await models.Group.findAll({
    where: { community_id: communityId, id: [...groupIds] },
    attributes: ["id", "community_id", "is_group_folder", "in_group_folder_id"],
    order: [["id", "asc"]],
    // Lock for recount now. Two batches upgrading SHARE on the same groups could deadlock.
    lock: applyingMoves
      ? transaction.LOCK.NO_KEY_UPDATE
      : transaction.LOCK.SHARE,
    transaction,
  });
  if (groups.length !== groupIds.size)
    throw new Error("Group outside the bulk update community");
  const destinations = new Set(moves.map(({ destination }) => destination));
  if (
    groups.some((group) => group.is_group_folder && destinations.has(group.id))
  )
    throw new Error("Cannot move a post into a group folder");
  const changes = [];
  for (const change of plan) {
    const post = byId.get(change.postId);
    if (!post || post.group_id !== change.groupId)
      throw new Error("Post missing from the configured group");
    const moving = change.destination !== change.groupId;
    const changesStatus =
      change.status !== null && post.official_status !== change.status;
    if (moving || changesStatus || change.message)
      changes.push({ post, change, moving });
  }
  const movedIds = new Set(
    moves.flatMap(({ groupId, destination }) => [groupId, destination]),
  );
  const movingGroups = applyingMoves
    ? groups.filter((group) => movedIds.has(group.id))
    : [];
  return { changes, moves, movingGroups };
}

async function summaryVoters(postIds: number[], transaction: Transaction) {
  if (!postIds.length) return [];
  return models.Endorsement.findAll({
    transaction,
    where: { post_id: postIds, value: { [Op.ne]: 0 } },
    attributes: ["user_id"],
    include: [{ model: models.User, required: true, attributes: [] }],
    group: ["Endorsement.user_id"],
  });
}

/** Validation and delivery share one plan. No queues are touched before commit. */
export async function processBulkStatusUpdate({
  bulkStatusUpdateId,
  verifyMode,
}: BulkStatusJob) {
  const pendingBulkUpdateId = await models.sequelize.transaction(
    async (transaction) => {
      const update = await models.BulkStatusUpdate.findByPk(
        bulkStatusUpdateId,
        {
          transaction,
          include: [{ model: models.User, required: true, attributes: ["id"] }],
          lock: { level: transaction.LOCK.UPDATE, of: models.BulkStatusUpdate },
        },
      );
      if (!update?.community_id || !update.User)
        throw new Error("Bulk status update not found");
      if (update.sent_at) return;
      // The plan may already have moved posts out of their original groups.
      // Resume the saved dispatches without revalidating or applying it again.
      if (await hasPendingBulkDispatches(models, update.id, transaction))
        return verifyMode ? undefined : update.id;
      const userId = update.User.id;
      const { changes, moves, movingGroups } = await lockTargets(
        planUpdates(update),
        update.community_id,
        transaction,
        verifyMode,
      );
      const context = await lockMoveLocation(
        update.community_id,
        movingGroups,
        transaction,
      );
      if (!context) throw new Error("Bulk status update not found");
      // The public summary groups posts by planned status, including zero.
      const summaryPostIds = changes
        .filter(({ change }) => change.status !== null)
        .map(({ post }) => post.id);
      const endorsements = await summaryVoters(summaryPostIds, transaction);
      log.info("Bulk status update checked", {
        bulkStatusUpdateId,
        verifyMode,
        posts: changes.length,
        moved: moves.length,
        recipients: endorsements.length,
      });
      if (verifyMode) return;

      const batch = new PostMoves(transaction);
      const events: number[] = [];
      for (const { post, change, moving } of changes) {
        const location = { ...context, group_id: change.destination };
        if (moving) await batch.move(post, location);
        const statusId = await updateStatus(post, change, userId, transaction);
        if (statusId) {
          const event = await models.AcActivity.create(
            {
              ...location,
              type: "activity.post.status.change",
              status: "active",
              access: models.AcActivity.ACCESS_PRIVATE,
              post_id: post.id,
              post_status_change_id: statusId,
              user_id: userId,
              actor: { userId },
              object: {
                bulkStatusUpdate: true,
                postId: post.id,
                groupId: change.destination,
                communityId: context.community_id,
                domainId: context.domain_id,
              },
            },
            { transaction },
          );
          events.push(event.id);
        }
      }
      await batch.finish();
      for (const { user_id } of endorsements) {
        if (!user_id) continue;
        const event = await models.AcActivity.create(
          {
            ...context,
            type: "activity.bulk.status.update",
            status: "active",
            access: models.AcActivity.ACCESS_PRIVATE,
            user_id,
            actor: { user: { id: user_id } },
            object: {
              bulkStatusUpdateId: update.id,
              communityId: context.community_id,
              domainId: context.domain_id,
            },
          },
          { transaction },
        );
        events.push(event.id);
      }
      if (!events.length) {
        await update.update({ sent_at: new Date() }, { transaction });
        return;
      }
      await models.BulkStatusDispatch.bulkCreate(
        events.map((activity_id) => ({
          bulk_status_update_id: update.id,
          activity_id,
        })),
        { transaction, returning: false },
      );
      return update.id;
    },
  );
  if (pendingBulkUpdateId !== undefined)
    await dispatchBulkActivities(pendingBulkUpdateId);
}
export default worker<"process-bulk-status-update">(processBulkStatusUpdate);
