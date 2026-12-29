import type { Response } from "express";
import type { Model } from "sequelize";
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

// The route's first lookup can go stale during authorization. Lock the same
// row the move handler updates, and save on that transaction's connection.
// Only run the existing counter, revision and activity work after commit.
export async function savePostContribution(
  models: Pick<typeof db, "Post" | "sequelize">,
  res: Response,
  record: Model
) {
  const reviewed: ReviewedPost | undefined = res.locals.reviewedPost;
  if (!reviewed) return record.save();

  const saved = await models.sequelize.transaction(async transaction => {
    const post = await models.Post.findOne({
      where: { id: reviewed.id, group_id: reviewed.group_id },
      attributes: ["id"], transaction, lock: transaction.LOCK.UPDATE,
    });
    if (!post) return;
    return record.save({ transaction });
  });
  // A move during authorization can also revoke access. Recheck after
  // releasing the transaction, before giving a destination-specific reason.
  if (!saved) rejectDestination(res, await reviewed.visibleGroup());
  return saved;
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
