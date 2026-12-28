import type { Response } from "express";
import type { Model } from "sequelize";
import type db from "../models/index.cjs";

export type ReviewedPost = { id: number; group_id: number };

export function groupChanged(res: Response) {
  res.status(409).json({ code: "PENDING_GROUP_CHANGED" });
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
      where: reviewed, attributes: ["id"], transaction, lock: transaction.LOCK.UPDATE,
    });
    if (!post) return;
    return record.save({ transaction });
  });
  if (!saved) groupChanged(res);
  return saved;
}
