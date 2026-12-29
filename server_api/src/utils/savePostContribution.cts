import type { Response } from "express";
import type { Model, Transaction } from "sequelize";
import type db from "../models/index.cjs";
import { countGroupVotes } from "./sessionEndorsements.cjs";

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
  reviewed: Pick<ReviewedPost, "id" | "group_id"> & Partial<Pick<ReviewedPost, "visibleGroup">>,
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
  if (saved === undefined) rejectDestination(res, await reviewed.visibleGroup?.());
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

type AllowanceModels = VoteModels & Pick<typeof db, "Group">;
type VoteAuthor = { user_id: number; data: Record<string, unknown>; user_agent: string; ip_address: string };

// Devices do not share browser locks. Take the same transaction-scoped
// PostgreSQL lock for an author's automatic vote and a vote on any idea in
// this group. Read the count in a separate statement after the wait.
async function reserveGroupVote(
  models: AllowanceModels, transaction: Transaction, userId: number, groupId: number,
  idea?: InstanceType<typeof db.Post>
) {
  await models.sequelize.query("SELECT pg_advisory_xact_lock($1::int, $2::int)", {
    bind: [userId, groupId], transaction,
  });
  const group = await models.Group.findOne({
    attributes: ["configuration"], where: { id: groupId }, transaction, lock: transaction.LOCK.SHARE,
  });
  if (!group) return "GROUP_NOT_FOUND";
  // Older groups can have a null configuration. Match groupAcceptsPosts:
  // creating ideas is allowed until the group explicitly restricts it.
  const settings: YpGroupConfiguration = group.configuration ?? {};
  if (idea) {
    if (settings.canAddNewPosts != null && settings.canAddNewPosts !== true) return "GROUP_POSTS_CLOSED";
    idea.status = settings.allPostsBlockedByDefault === true ? "blocked" : "published";
  }
  const raw = settings.maxNumberOfGroupVotes;
  if (raw == null) return;
  const limit = Number(raw);
  if ((typeof raw !== "string" && typeof raw !== "number") || !Number.isSafeInteger(limit) || limit < 0) {
    throw new Error("Invalid group vote limit");
  }
  if (limit > 0 && await countGroupVotes(models, userId, groupId, transaction) >= limit) return "GROUP_VOTE_LIMIT";
}

function rejectGroupWrite(res: Response, code: string) {
  if (code === "GROUP_NOT_FOUND") res.sendStatus(404);
  else res.status(409).json({ code, isError: true });
  return null;
}

export async function saveIdeaWithAuthorVote(
  models: AllowanceModels, res: Response, post: InstanceType<typeof db.Post>, author: VoteAuthor
) {
  const endorsement = await models.sequelize.transaction(async transaction => {
    const rejection = await reserveGroupVote(models, transaction, author.user_id, Number(post.group_id), post);
    if (rejection) return rejection;
    await post.save({ transaction });
    return models.Endorsement.build({
      ...author, post_id: post.id, value: 1, status: "active",
    }).save({ transaction });
  });
  return typeof endorsement === "string" ? rejectGroupWrite(res, endorsement) : endorsement;
}

function findEndorsement(models: VoteModels, postId: number, userId: number, transaction: Transaction) {
  return models.Endorsement.findOne({
    where: { post_id: postId, user_id: userId },
    include: [{ model: models.Post, attributes: ["id", "group_id"], required: true }],
    transaction, lock: transaction.LOCK.UPDATE,
  });
}

// A second device can receive an unchanged result while the first request
// is still creating its activity. Commit the selection and both counters
// together so the second device immediately reads the corresponding totals.
async function persistVote(
  endorsement: InstanceType<typeof db.Endorsement>, oldEndorsementValue: number | undefined,
  locked: { transaction: Transaction; post?: InstanceType<typeof db.Post> }
) {
  await endorsement.save({ transaction: locked.transaction });
  if (locked.post) {
    const old = oldEndorsementValue ?? 0;
    await locked.post.increment({
      counter_endorsements_up: Number(endorsement.value > 0) - Number(old > 0),
      counter_endorsements_down: Number(endorsement.value < 0) - Number(old < 0),
    }, { transaction: locked.transaction });
  }
  return { endorsement, oldEndorsementValue };
}

export async function savePostEndorsement(
  models: AllowanceModels, res: Response, input: VoteAuthor & { post_id: number; value: number }, groupId: number
) {
  const reviewed: ReviewedPost | undefined = res.locals.reviewedPost;
  // Ordinary clients share the same quota. A move after authorization is
  // treated as a missing post unless there is a reviewed visibility check.
  const target = reviewed ?? { id: input.post_id, group_id: groupId };
  const result = await withReviewedPost(models, res, target, async locked => {
    // Read only after locking the post. The post lock also serializes two
    // first votes, when there is no endorsement row to lock yet.
    let endorsement = await findEndorsement(models, input.post_id, input.user_id, locked.transaction);
    const oldEndorsementValue = endorsement?.value ? Math.sign(endorsement.value) : undefined;
    if (reviewed && endorsement && oldEndorsementValue === input.value) return { endorsement, oldEndorsementValue };
    // At the limit the UI blocks both directions on an unselected idea.
    // Releasing a positive vote must always remain possible.
    if (oldEndorsementValue !== 1 && oldEndorsementValue !== input.value) {
      const rejection = await reserveGroupVote(models, locked.transaction, input.user_id, target.group_id);
      if (rejection) return rejection;
    }
    if (endorsement) {
      endorsement.value = input.value;
      endorsement.status = "active";
      endorsement.set("data", input.data);
    } else {
      endorsement = models.Endorsement.build({ ...input, status: "active" });
    }
    // The original endpoint still runs its own counter callback.
    return persistVote(endorsement, oldEndorsementValue, reviewed ? locked : { transaction: locked.transaction });
  });
  return typeof result === "string" ? rejectGroupWrite(res, result) : result;
}

export async function removePostEndorsement(
  models: VoteModels, res: Response, postId: number, userId: number, direction: number | undefined,
  groupId: number
) {
  const reviewed: ReviewedPost | undefined = res.locals.reviewedPost;
  const target = reviewed ?? { id: postId, group_id: groupId };
  const result = await withReviewedPost(models, res, target, async locked => {
    const endorsement = await findEndorsement(models, postId, userId, locked.transaction);
    if (!endorsement || (reviewed && endorsement.value !== direction)) return null;
    // Older clients remove the current vote without specifying a direction.
    // A concurrent removal may have already cleared it under these locks.
    const oldEndorsementValue = Math.sign(endorsement.value);
    if (oldEndorsementValue === 0) return { endorsement, oldEndorsementValue };
    endorsement.value = 0;
    return persistVote(endorsement, oldEndorsementValue, locked);
  });
  if (result === null && reviewed) res.status(409).json({ code: "PENDING_VOTE_CHANGED" });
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
