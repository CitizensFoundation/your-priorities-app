export interface VoteCopies {
  postId: number;
  copies: Set<YpPostData>;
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

// The list, detail cache and mounted controls may each have a distinct
// object for one idea. Include offscreen rows and deduplicate shared objects.
function voteCopies(postId: number, groupId: number, post?: YpPostData) {
  const cache = window.appGlobals.cache;
  const copies = new Set<YpPostData>();
  for (const item of [post, cache?.postItemsCache?.[postId], cache?.cachedPostItem,
    cache?.currentPostListForGroup?.[groupId]?.find(row => row.id === postId)]) {
    if (item?.id === postId) copies.add(item);
  }
  document.dispatchEvent(new CustomEvent<VoteCopies>("yp-collect-vote-posts", { detail: { postId, copies } }));
  return copies;
}

export function captureVoteBaseline(postId: number, groupId: number, post?: YpPostData) {
  const counts = new Map<YpPostData, { up: number; down: number }>();
  for (const copy of voteCopies(postId, groupId, post)) {
    counts.set(copy, { up: copy.counter_endorsements_up, down: copy.counter_endorsements_down });
  }
  const previous = window.appUser.endorsementPostsIndex[postId]?.value ?? 0;
  return { postId, groupId, counts, previous };
}

function notifyVote(postId: number) {
  document.dispatchEvent(new CustomEvent("yp-vote-confirmed", { detail: { postId } }));
}

export async function confirmVote(result: YpEndorseResponse, baseline: ReturnType<typeof captureVoteBaseline>) {
  const { postId, groupId, counts } = baseline;
  const user = window.appUser;
  const account = user.user;
  const { endorsement: vote, oldEndorsementValue: old } = result;
  const copies = voteCopies(postId, groupId);
  let refresh = false;
  // A list loaded after the server counted the vote may already include it.
  // A delta is safe only for an unchanged copy from before this request.
  for (const copy of counts.keys()) copies.add(copy);
  for (const copy of copies) {
    if (copy.id !== postId) continue;
    // Another device may have switched the vote after our session check.
    // Its server transition is only a valid delta for the same starting vote.
    const before = baseline.previous === (old ?? 0) ? counts.get(copy) : undefined;
    if (!before || before.up !== copy.counter_endorsements_up || before.down !== copy.counter_endorsements_down) {
      refresh = true;
      continue;
    }
    copy.counter_endorsements_up = Math.max(0, (before.up || 0) - Number(old > 0) + Number(vote.value > 0));
    copy.counter_endorsements_down = Math.max(0, (before.down || 0) - Number(old < 0) + Number(vote.value < 0));
  }
  const group = [...copies].find(copy => copy.Group?.id === groupId)?.Group ??
    window.appGlobals.currentGroup;
  user.updateEndorsementForPost(
    postId, { ...vote, post_id: postId, group_id: groupId },
    group?.id === groupId ? group : undefined
  );
  notifyVote(postId);
  if (refresh) {
    // Keep the reservation until the totals are reconciled. The vote itself
    // was already confirmed, so a failed read must not trigger another write.
    const snapshot = await window.serverApi.getPost(postId, true).catch(() => null);
    if (window.appUser !== user || user.user !== account) return;
    if (!applyVoteTotals(snapshot, postId, groupId)) window.appGlobals.groupNeedsRefresh = true;
  }
}

export function readVoteTotals(snapshot: YpPostData | null, postId: number, groupId: number) {
  if (!snapshot || snapshot.id !== postId || snapshot.group_id !== groupId ||
      (snapshot.Group?.id != null && snapshot.Group.id !== groupId) ||
      ("error" in snapshot && snapshot.error) || ("isError" in snapshot && snapshot.isError)) return false;
  const { counter_endorsements_up: up, counter_endorsements_down: down } = snapshot;
  if (!Number.isSafeInteger(up) || up < 0 || !Number.isSafeInteger(down) || down < 0) return false;
  return { counter_endorsements_up: up, counter_endorsements_down: down };
}

export function applyVoteTotals(
  snapshot: YpPostData | null, postId: number, groupId: number, post?: YpPostData
) {
  const totals = readVoteTotals(snapshot, postId, groupId);
  if (!totals) return false;
  for (const copy of voteCopies(postId, groupId, post)) {
    Object.assign(copy, totals);
  }
  notifyVote(postId);
  return true;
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
