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

type LockedPost = { transaction: Transaction; post: InstanceType<typeof db.Post> };

// Lock the post before reading or saving any reviewed contribution. The
// destination can change between the route's lookup and authorization.
async function withReviewedPost<T>(
  models: Pick<typeof db, "Post" | "sequelize">,
  res: Response,
  reviewed: ReviewedPost,
  write: (locked: LockedPost) => Promise<T>
) {
  const saved = await models.sequelize.transaction(async transaction => {
    const post = await models.Post.findOne({
      where: { id: reviewed.id, group_id: reviewed.group_id },
      attributes: ["id"], transaction, lock: transaction.LOCK.UPDATE,
    });
    if (post) return write({ transaction, post });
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
  return withReviewedPost(models, res, reviewed, ({ transaction }) => record.save({ transaction }));
}

type VoteModels = Pick<typeof db, "Post" | "sequelize" | "Endorsement">;

function findEndorsement(models: VoteModels, postId: number, userId: number, transaction?: Transaction) {
  return models.Endorsement.findOne({
    where: { post_id: postId, user_id: userId },
    include: [{ model: models.Post, attributes: ["id", "group_id"], required: !!transaction }],
    ...(transaction && { transaction, lock: transaction.LOCK.UPDATE }),
  });
}

// A second device can receive an unchanged result while the first request
// is still creating its activity. Commit the selection and both counters
// together so the second device immediately reads the corresponding totals.
async function persistVote(
  endorsement: InstanceType<typeof db.Endorsement>, oldEndorsementValue: number | undefined, locked?: LockedPost
) {
  await endorsement.save(locked && { transaction: locked.transaction });
  if (locked) {
    const old = oldEndorsementValue ?? 0;
    await locked.post.increment({
      counter_endorsements_up: Number(endorsement.value > 0) - Number(old > 0),
      counter_endorsements_down: Number(endorsement.value < 0) - Number(old < 0),
    }, { transaction: locked.transaction });
  }
  return { endorsement, oldEndorsementValue };
}

export async function savePostEndorsement(
  models: VoteModels, res: Response,
  input: { post_id: number; user_id: number; value: number; data: Record<string, unknown>;
    user_agent: string; ip_address: string }
) {
  const reviewed: ReviewedPost | undefined = res.locals.reviewedPost;
  const save = async (locked?: LockedPost) => {
    // Read only after locking the post. The post lock also serializes two
    // first votes, when there is no endorsement row to lock yet.
    let endorsement = await findEndorsement(models, input.post_id, input.user_id, locked?.transaction);
    const oldEndorsementValue = endorsement?.value ? Math.sign(endorsement.value) : undefined;
    if (endorsement) {
      if (reviewed && oldEndorsementValue === input.value) return { endorsement, oldEndorsementValue };
      endorsement.value = input.value;
      endorsement.status = "active";
      endorsement.set("data", input.data);
    } else {
      endorsement = models.Endorsement.build({ ...input, status: "active" });
    }
    return persistVote(endorsement, oldEndorsementValue, locked);
  };
  return reviewed ? withReviewedPost(models, res, reviewed, save) : save();
}

export async function removePostEndorsement(
  models: VoteModels, res: Response, postId: number, userId: number, direction: number | undefined
) {
  const reviewed: ReviewedPost | undefined = res.locals.reviewedPost;
  const remove = async (locked?: LockedPost) => {
    const endorsement = await findEndorsement(models, postId, userId, locked?.transaction);
    if (!endorsement || (reviewed && endorsement.value !== direction)) return null;
    const oldEndorsementValue = Math.sign(endorsement.value);
    endorsement.value = 0;
    return persistVote(endorsement, oldEndorsementValue, locked);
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
