import type { Response } from "express";
import type { Model, Transaction } from "sequelize";
import type db from "../models/index.cjs";

export type ReviewedPost = {
  id: number;
  group_id: number;
  visibleGroup: () => Promise<number | undefined>;
};

export function rejectDestination(res: Response, visibleGroupId: number | undefined) {
  if (visibleGroupId == null) res.sendStatus(404);
  else res.status(409).json({ code: "PENDING_GROUP_CHANGED" });
}

// Lock the post before reading or saving any reviewed contribution. The
// destination can change between the route's lookup and authorization.
async function withReviewedPost<T>(
  models: Pick<typeof db, "Post" | "sequelize">,
  res: Response,
  reviewed: ReviewedPost,
  write: (transaction: Transaction) => Promise<T>
) {
  const saved = await models.sequelize.transaction(async transaction => {
    const post = await models.Post.findOne({
      where: { id: reviewed.id, group_id: reviewed.group_id },
      attributes: ["id"], transaction, lock: transaction.LOCK.UPDATE,
    });
    if (post) return write(transaction);
  });
  // A move can also revoke access. Recheck after releasing the transaction.
  if (saved === undefined) rejectDestination(res, await reviewed.visibleGroup());
  return saved;
}

export async function savePostContribution(
  models: Pick<typeof db, "Post" | "sequelize">,
  res: Response,
  record: Model
) {
  const reviewed: ReviewedPost | undefined = res.locals.reviewedPost;
  if (!reviewed) return record.save();
  return withReviewedPost(models, res, reviewed, transaction => record.save({ transaction }));
}

export async function removePostEndorsement(
  models: Pick<typeof db, "Post" | "sequelize" | "Endorsement">,
  res: Response, postId: number, userId: number, direction: number | undefined
) {
  const reviewed: ReviewedPost | undefined = res.locals.reviewedPost;
  const remove = async (transaction?: Transaction) => {
    // A guarded DELETE means "remove this direction". Read the account's
    // vote under its own lock too, including when a legacy client switched it.
    const endorsement = await models.Endorsement.findOne({
      where: { post_id: postId, user_id: userId },
      include: [{ model: models.Post, attributes: ["id", "group_id"], required: !!transaction }],
      ...(transaction && { transaction, lock: transaction.LOCK.UPDATE }),
    });
    if (!endorsement || (reviewed && endorsement.value !== direction)) return null;
    const oldEndorsementValue = Math.sign(endorsement.value);
    endorsement.value = 0;
    await endorsement.save(transaction ? { transaction } : undefined);
    return { endorsement, oldEndorsementValue };
  };
  if (!reviewed) return remove();
  const result = await withReviewedPost(models, res, reviewed, remove);
  if (result === null) res.status(409).json({ code: "PENDING_VOTE_CHANGED" });
  return result;
}

// Confirmation can trigger an immediate read for a replacement list row.
// Wait for each counter write, including both halves of a vote switch.
export async function updateVoteCounter(
  models: Pick<typeof db, "Post">, postId: string | number,
  column: "counter_endorsements_up" | "counter_endorsements_down", delta: 1 | -1
) {
  const post = await models.Post.findOne({
    where: { id: postId }, attributes: ["id", "group_id"],
  });
  if (!post) throw new Error("Post missing during endorsement count update");
  if (delta === 1) await post.increment(column);
  else await post.decrement(column);
  return post.group_id;
}
