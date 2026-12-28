// Both a list and the post header can render the same object at the same time.
export interface ConfirmedVote {
  result: YpEndorseResponse;
  counted: WeakSet<YpPostData>;
}

export function isConfirmedVote(
  result: YpEndorseResponse | null | undefined,
  postId: number,
  expected: number,
  userId: number
): result is YpEndorseResponse {
  if (!result || typeof result !== "object" || ("error" in result && result.error) ||
      ("isError" in result && result.isError)) return false;
  return matchesEndorsement(result.endorsement, postId, expected, userId) &&
    (result.oldEndorsementValue == null || [-1, 0, 1].includes(result.oldEndorsementValue));
}

function matchesEndorsement(vote: YpEndorsement, postId: number, expected: number, userId: number) {
  return !!vote && Number(vote.post_id) === postId && vote.value === expected &&
    (vote.Post?.id == null || Number(vote.Post.id) === postId) &&
    (!("user_id" in vote) || Number(vote.user_id) === userId);
}

// Creation already includes the author's vote in the post totals. Only update
// the signed-in user's selection and allowance, without counting the vote twice.
export function registerAuthorEndorsement(post: YpPostData, savedGroupId?: number) {
  const vote = post.newEndorsement;
  const userId = window.appUser?.user?.id;
  if (!vote || !userId || (post.user_id != null && Number(post.user_id) !== userId) ||
      !matchesEndorsement(vote, post.id, 1, userId)) return;
  const groupId = post.group_id ?? savedGroupId ?? post.Group?.id;
  window.appUser.updateEndorsementForPost(post.id, { ...vote, group_id: groupId });
}

// The admin form stores numeric settings as text. Zero and absent values
// mean unlimited. Keep malformed limits distinct so replay can fail safely.
export function groupVoteLimit(raw: unknown) {
  if (raw == null) return 0;
  if (typeof raw !== "string" && typeof raw !== "number") return undefined;
  const limit = Number(raw);
  return Number.isSafeInteger(limit) && limit >= 0 ? limit : undefined;
}

export function voteBlockedByLimit(current: number, requested: number, used?: number, limit?: number) {
  // At the limit, allow undo in either direction and switching a positive vote.
  return current <= 0 && current !== requested && limit != null && limit > 0 && (used ?? 0) >= limit;
}

export function countVote(post: YpPostData, { result, counted }: ConfirmedVote) {
  if (counted.has(post)) return;
  counted.add(post);
  const old = result.oldEndorsementValue;
  const value = result.endorsement.value;
  post.counter_endorsements_up = Math.max(0,
    (post.counter_endorsements_up || 0) - Number(old > 0) + Number(value > 0));
  post.counter_endorsements_down = Math.max(0,
    (post.counter_endorsements_down || 0) - Number(old < 0) + Number(value < 0));
}

export function confirmVote(result: YpEndorseResponse, post?: YpPostData, savedGroupId?: number) {
  const vote = result.endorsement;
  const postId = Number(vote.post_id);
  const cache = window.appGlobals.cache;
  const cached = cache?.postItemsCache?.[postId];
  const selected = cache?.cachedPostItem?.id === postId ? cache.cachedPostItem : undefined;
  const groupId = vote.Post?.group_id ?? post?.group_id ?? savedGroupId ?? cached?.group_id ?? selected?.group_id;
  const row = cache?.currentPostListForGroup?.[groupId]?.find(item => item.id === postId);
  // A sorted list can hold a different object from the detail cache. An
  // offscreen row won't receive the event, so update each distinct copy now.
  const detail: ConfirmedVote = { result, counted: new WeakSet() };
  for (const copy of [post, cached, selected, row]) {
    if (copy) countVote(copy, detail);
  }

  const group = post?.Group ?? row?.Group ?? selected?.Group ?? cached?.Group ?? window.appGlobals.currentGroup;
  window.appUser.updateEndorsementForPost(
    postId, { ...vote, post_id: postId, group_id: groupId },
    group?.id === groupId ? group : undefined
  );
  document.dispatchEvent(new CustomEvent("yp-vote-confirmed", { detail }));
}

export function countPositiveVotes(votes: YpEndorsement[] | undefined, groupId: number) {
  return votes?.filter(vote =>
    (vote.Post?.group_id ?? vote.group_id) === groupId && vote.value > 0
  ).length ?? 0;
}

// The same post can be mounted in a list and its detail view. When a group
// limits votes, wait for the count to settle before accepting another vote.
const inFlight = new Set<string>();

export interface PendingVoteChange {
  userId: number;
  // A new idea reserves the group allowance before it has a post ID.
  postId?: number;
  groupId?: number;
}

export function votePending(userId: number, postId: number | undefined, groupId?: number) {
  return (postId != null && inFlight.has(`${userId}:post:${postId}`)) ||
    (!!groupId && inFlight.has(`${userId}:group:${groupId}`));
}

export function claimVote(userId: number, postId: number | undefined, groupId?: number) {
  if ((postId == null && !groupId) || votePending(userId, postId, groupId)) return;
  const keys = postId == null ? [] : [`${userId}:post:${postId}`];
  if (groupId) keys.push(`${userId}:group:${groupId}`);
  const notify = () => document.dispatchEvent(new CustomEvent<PendingVoteChange>(
    "yp-vote-pending-changed", { detail: { userId, postId, groupId } }
  ));
  for (const key of keys) inFlight.add(key);
  notify();
  return () => {
    for (const key of keys) inFlight.delete(key);
    notify();
  };
}
