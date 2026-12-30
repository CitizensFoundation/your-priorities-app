import { literal, Op, type Transaction } from "sequelize";
import type db from "../models/index.cjs";
import { serializeEndorsement } from "../controllers/shared/votes.js";
import { pendingIdea } from "./contentSelection.js";

type VoteModels = Pick<typeof db, "Endorsement" | "Post">;

function sessionPostScope(models: VoteModels, userId: number) {
  // Keep the fallback in the same query as the votes. A session can span
  // many groups and only unmarked legacy submissions need this lookup.
  const pending = pendingIdea(
    models.Post.CONTENT_IDEA,
    literal(`EXISTS (
      SELECT 1 FROM groups g
      WHERE g.id = "Post".group_id AND NOT g.deleted
        AND g.configuration @> '{"allPostsBlockedByDefault":true}'
    )`),
  );
  return {
    deleted: false,
    [Op.or]: [{ status: "published" }, { ...pending, user_id: userId }],
  };
}

export function countGroupVotes(
  models: VoteModels,
  userId: number,
  groupId: number,
  transaction: Transaction,
) {
  return models.Endorsement.count({
    where: { user_id: userId, value: { [Op.gt]: 0 } },
    include: [
      {
        model: models.Post.unscoped(),
        required: true,
        attributes: [],
        where: { ...sessionPostScope(models, userId), group_id: groupId },
      },
    ],
    transaction,
  });
}

// The automatic author vote consumes an allowance even before publication.
// Return its group in the same snapshot as the other votes. The public Post
// scope and non-session lookups (e.g. password reset) stay published-only.
export async function getSessionEndorsements(
  models: VoteModels,
  userId: number,
  includeOwnPending: boolean,
) {
  const votes = await models.Endorsement.findAll({
    where: { user_id: userId },
    attributes: ["id", "value", "post_id"],
    include: [
      {
        model: includeOwnPending ? models.Post.unscoped() : models.Post,
        required: true,
        attributes: ["group_id"],
        where: includeOwnPending ? sessionPostScope(models, userId) : undefined,
      },
    ],
  });
  return votes.map(serializeEndorsement);
}
