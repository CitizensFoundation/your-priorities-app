import { Op, type Transaction } from "sequelize";
import models from "../../models/index.cjs";
import type { Post } from "../../models/instances.js";
import log from "../../utils/loggerTs.js";
import { movePost } from "../engine/posts/movePost.js";
import { planUpdates, type PlannedChange } from "../engine/posts/bulkPlan.js";
import { worker } from "./handler.js";
import type { BulkStatusJob } from "./jobTypes.js";
import queue from "./queue.cjs";

async function updateStatus(
  post: Post,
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

/** Validation and delivery share one plan. No queues are touched before commit. */
export async function processBulkStatusUpdate({
  bulkStatusUpdateId,
  verifyMode,
}: BulkStatusJob) {
  const activityIds = await models.sequelize.transaction(
    async (transaction) => {
      const update = await models.BulkStatusUpdate.findByPk(
        bulkStatusUpdateId,
        {
          transaction,
          include: [
            {
              model: models.Community,
              required: true,
              attributes: ["id", "domain_id"],
            },
            { model: models.User, required: true, attributes: ["id"] },
          ],
          lock: { level: transaction.LOCK.UPDATE, of: models.BulkStatusUpdate },
        },
      );
      if (!update?.Community?.domain_id || !update.User)
        throw new Error("Bulk status update not found");
      if (update.sent_at) return [];
      const userId = update.User.id;
      const context = {
        community_id: update.Community.id,
        domain_id: update.Community.domain_id,
      };
      const plan = planUpdates(update);
      const groups = await models.Group.findAll({
        transaction,
        where: {
          community_id: context.community_id,
          id: {
            [Op.in]: plan.flatMap((change) => [
              change.groupId,
              change.destination,
            ]),
          },
        },
        attributes: ["id"],
        order: [["id", "asc"]],
        lock: transaction.LOCK.SHARE,
      });
      const validGroups = new Set(groups.map((group) => group.id));
      const events: number[] = [];
      const postIds: number[] = [];
      let moved = 0;
      for (const change of plan) {
        if (
          !validGroups.has(change.groupId) ||
          !validGroups.has(change.destination)
        )
          throw new Error("Group outside the bulk update community");
        const post = await models.Post.findOne({
          where: { id: change.postId, group_id: change.groupId },
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        if (!post) throw new Error("Post missing from the configured group");
        const moving = change.destination !== change.groupId;
        const changesStatus =
          change.status !== null && post.official_status !== change.status;
        if (!moving && !changesStatus && !change.message) continue;
        postIds.push(post.id);
        if (moving) moved++;
        if (verifyMode) continue;
        const location = { ...context, group_id: change.destination };
        if (moving) await movePost(post, location, transaction);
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
      const endorsements = await models.Endorsement.findAll({
        transaction,
        where: { post_id: { [Op.in]: postIds } },
        attributes: ["user_id"],
        include: [{ model: models.User, required: true, attributes: [] }],
        group: ["Endorsement.user_id"],
      });
      log.info("Bulk status update checked", {
        bulkStatusUpdateId,
        verifyMode,
        posts: postIds.length,
        moved,
        recipients: endorsements.length,
      });
      if (verifyMode || !postIds.length) return [];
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
      await update.update({ sent_at: new Date() }, { transaction });
      return events;
    },
  );
  for (const id of activityIds) queue.add("process-activity", { id }, "high");
}
export default worker<"process-bulk-status-update">(processBulkStatusUpdate);
