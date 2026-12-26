import { Op } from "sequelize";
import models from "../../../models/index.cjs";
import type { ModerationJob } from "../../workers/jobTypes.js";
import { refreshCommunity } from "../../../utils/contentCounters.js";
import { anonymousSystemUser } from "../../utils/get_anonymous_system_user.js";
import queue from "../../workers/queue.cjs";
import {
  allowed,
  getScope,
  moderationAction,
  moderationSelection,
  scopeInclude,
  type Scope,
  type Action,
  type Selection,
} from "./scope.js";

async function updateFor(action: Action) {
  switch (action) {
    case "block":
      return { status: "blocked" };
    case "approve":
      return { status: "published" };
    case "clearFlags":
      return { counter_flags: 0 };
    case "anonymize":
      return {
        user_id: (await anonymousSystemUser()).id,
        ip_address: "127.0.0.1",
      };
    case "delete":
      return { deleted: true };
  }
}

type Changed = Selection & { userId: number | null };
function followUp(action: Action, { id, modelType, userId }: Changed) {
  const post = modelType === "post";
  const target = post ? { postId: id } : { pointId: id };
  if (action === "anonymize")
    queue.add(
      "process-anonymization",
      {
        type: post ? "anonymize-post-activities" : "anonymize-point-activities",
        ...target,
        userId: userId ?? undefined,
      },
      "high",
    );
  if (action === "delete")
    queue.add(
      "process-deletion",
      {
        type: post ? "delete-post-activities" : "delete-point-activities",
        ...target,
      },
      "high",
    );
  queue.add(
    "process-similarities",
    { type: "update-collection", ...target },
    "low",
    { delay: 5000 },
  );
}

export async function moderate(
  scope: Scope,
  action: Action,
  selection: Selection[],
  bulk: boolean,
) {
  if (!allowed(scope, action))
    throw new Error("Invalid user moderation action");
  const postIds = selection
    .filter((s) => s.modelType === "post")
    .map((s) => s.id);
  const pointIds = selection
    .filter((s) => s.modelType === "point")
    .map((s) => s.id);
  const values = await updateFor(action);
  const affected = await models.sequelize.transaction(async (transaction) => {
    // Sequelize update does not apply include joins. Lock scoped rows first and
    // only update their verified IDs, including any points inherited from a post.
    const base = {
      transaction,
      attributes: ["id", "user_id", "status"],
      order: [["id", "asc"]] as [string, "asc"][],
    };
    const posts = postIds.length
      ? await models.Post.unscoped().findAll({
          ...base,
          where: { id: postIds, deleted: false },
          include: [scopeInclude(scope)],
          lock: { level: transaction.LOCK.UPDATE, of: models.Post },
        })
      : [];
    const parents = bulk
      ? posts.filter((row) => row.status === "published").map((row) => row.id)
      : [];
    const points =
      pointIds.length || parents.length
        ? await models.Point.unscoped().findAll({
            ...base,
            where: {
              deleted: false,
              [Op.or]: [
                { id: pointIds },
                { post_id: parents, status: "published" },
              ],
            },
            include: [scopeInclude(scope)],
            lock: { level: transaction.LOCK.UPDATE, of: models.Point },
          })
        : [];
    if (posts.length)
      await models.Post.unscoped().update(values, {
        where: { id: posts.map((row) => row.id), deleted: false },
        transaction,
      });
    if (points.length)
      await models.Point.unscoped().update(values, {
        where: { id: points.map((row) => row.id), deleted: false },
        transaction,
      });
    if (bulk && (posts.length || points.length)) {
      const communityId =
        scope.key === "communityId"
          ? scope.id
          : scope.key === "groupId"
            ? (
                await models.Group.findByPk(scope.id, {
                  transaction,
                  attributes: ["community_id"],
                })
              )?.community_id
            : null;
      if (communityId) await refreshCommunity(communityId, transaction);
    }
    return [
      ...posts.map(({ id, user_id }) => ({
        id,
        userId: user_id,
        modelType: "post" as const,
      })),
      ...points.map(({ id, user_id }) => ({
        id,
        userId: user_id,
        modelType: "point" as const,
      })),
    ];
  });
  for (const item of affected) followUp(action, item);
  return affected.length;
}

export async function performManyModerationActions(job: ModerationJob) {
  return moderate(
    getScope(job),
    moderationAction.parse(job.actionType),
    moderationSelection.array().parse(job.items),
    true,
  );
}
