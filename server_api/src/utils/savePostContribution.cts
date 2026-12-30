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

// Read participation rules after the destination (and any allowance) is
// locked. A settings update must wait until the write has committed.
async function lockedGroup(
  models: Pick<typeof db, "Group">, transaction: Transaction, groupId: number
) {
  const group = await models.Group.findOne({
    attributes: ["id", "configuration"], where: { id: groupId }, transaction, lock: transaction.LOCK.SHARE,
  });
  // Legacy groups can have a null configuration. A missing row is different.
  return group ? { group, settings: group.configuration ?? {} } : undefined;
}

export async function savePostContribution(
  models: Pick<typeof db, "Post" | "Group" | "sequelize">,
  res: Response,
  record: Model,
  input: { value: number; audioId?: number; videoId?: number }
) {
  const reviewed: ReviewedPost | undefined = res.locals.reviewedPost;
  if (!reviewed) return record.save();
  const result = await withReviewedPost(models, res, reviewed, async ({ transaction }) => {
    const locked = await lockedGroup(models, transaction, reviewed.group_id);
    if (!locked) return "GROUP_NOT_FOUND";
    const { group, settings } = locked;
    const { value, audioId, videoId } = input;
    if ((value !== 1 && value !== -1) || settings.hideDebate ||
        (value === 1 ? settings.hidePointFor : settings.hidePointAgainst) ||
        (audioId != null && settings.allowPointAudioUploads !== true) ||
        (videoId != null && settings.allowPointVideoUploads !== true)) return "GROUP_DEBATE_CLOSED";
    if (settings.disableDebate) {
      // The point author comes from Passport. Never take an admin flag or
      // user ID from the request body. Lock the membership through commit.
      const author = record.get("user_id");
      if (settings.allowAdminsToDebate !== true || typeof author !== "number" ||
          !Number.isSafeInteger(author) || author < 1 ||
          !await group.hasGroupAdmin(author, { transaction, lock: transaction.LOCK.SHARE })) {
        return "GROUP_DEBATE_CLOSED";
      }
    }
    return record.save({ transaction });
  });
  return typeof result === "string" ? rejectGroupWrite(res, result) : result;
}

type VoteModels = Pick<typeof db, "Post" | "sequelize" | "Endorsement">;
type AllowanceModels = VoteModels & Pick<typeof db, "Group">;
type VoteAuthor = { user_id: number; data: Record<string, unknown>; user_agent: string; ip_address: string };

async function checkGroupVote(
  models: AllowanceModels, transaction: Transaction, userId: number, groupId: number,
  action: { idea: InstanceType<typeof db.Post> } | { previous: number | undefined; value: number }
) {
  // Both directions on an unselected post need remaining allowance. A
  // removal or a switch away from an upvote still needs voting permission.
  const checkLimit = "idea" in action ||
    (action.value !== 0 && action.previous !== 1 && action.previous !== action.value);
  if (checkLimit) {
    // Devices share this account/group lock with automatic author votes.
    // Read the count in a separate statement after the wait.
    await models.sequelize.query("SELECT pg_advisory_xact_lock($1::int, $2::int)", {
      bind: [userId, groupId], transaction,
    });
  }
  const locked = await lockedGroup(models, transaction, groupId);
  if (!locked) return "GROUP_NOT_FOUND";
  const { settings } = locked;
  if ("idea" in action) {
    if (settings.canAddNewPosts != null && settings.canAddNewPosts !== true) return "GROUP_POSTS_CLOSED";
    action.idea.status = settings.allPostsBlockedByDefault === true ? "blocked" : "published";
  } else if (settings.canVote !== true || (action.value < 0 && settings.hideDownVoteForPost)) {
    return "GROUP_VOTING_CLOSED";
  }
  if (!checkLimit) return;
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
    const rejection = await checkGroupVote(models, transaction, author.user_id, Number(post.group_id), { idea: post });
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
  locked: LockedPost
) {
  await endorsement.save({ transaction: locked.transaction });
  const old = oldEndorsementValue ?? 0;
  await locked.post.increment({
    counter_endorsements_up: Number(endorsement.value > 0) - Number(old > 0),
    counter_endorsements_down: Number(endorsement.value < 0) - Number(old < 0),
  }, { transaction: locked.transaction });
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
    const rejection = await checkGroupVote(models, locked.transaction, input.user_id, target.group_id, {
      previous: oldEndorsementValue, value: input.value,
    });
    if (rejection) return rejection;
    if (endorsement && oldEndorsementValue === input.value) return { endorsement, oldEndorsementValue };
    if (endorsement) {
      endorsement.value = input.value;
      endorsement.status = "active";
      endorsement.set("data", input.data);
    } else {
      endorsement = models.Endorsement.build({ ...input, status: "active" });
    }
    return persistVote(endorsement, oldEndorsementValue, locked);
  });
  return typeof result === "string" ? rejectGroupWrite(res, result) : result;
}

export async function removePostEndorsement(
  models: AllowanceModels, res: Response, postId: number, userId: number, direction: number | undefined,
  groupId: number
) {
  const reviewed: ReviewedPost | undefined = res.locals.reviewedPost;
  const target = reviewed ?? { id: postId, group_id: groupId };
  const result = await withReviewedPost(models, res, target, async locked => {
    const endorsement = await findEndorsement(models, postId, userId, locked.transaction);
    const rejection = await checkGroupVote(models, locked.transaction, userId, target.group_id, {
      previous: endorsement?.value, value: 0,
    });
    if (rejection) return rejection;
    if (!endorsement || (reviewed && endorsement.value !== direction)) return null;
    // Older clients remove the current vote without specifying a direction.
    // A concurrent removal may have already cleared it under these locks.
    const oldEndorsementValue = Math.sign(endorsement.value);
    if (oldEndorsementValue === 0) return { endorsement, oldEndorsementValue };
    endorsement.value = 0;
    return persistVote(endorsement, oldEndorsementValue, locked);
  });
  if (typeof result === "string") return rejectGroupWrite(res, result);
  if (result === null && reviewed) res.status(409).json({ code: "PENDING_VOTE_CHANGED" });
  return result;
}
