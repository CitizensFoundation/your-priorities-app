import { YpAccessHelpers } from "../common/YpAccessHelpers.js";
import { submissionHeaders } from "../common/YpServerApi.js";
import { YpCodeBase } from "../common/YpCodeBaseclass.js";
import {
  applyVoteTotals, captureVoteBaseline, claimVote, confirmVote, groupVoteLimit,
  isConfirmedVote, registerAuthorEndorsement, voteBlockedByLimit,
} from "../yp-post/endorsement.js";

type SendResult = "sent" | "account" | "failed" | "changed" | "limit" | "closed" | "recorded";

const prefix = "yp-pending-v2-";

function revision() {
  return crypto.getRandomValues(new Uint32Array(3)).join("-");
}

function validId(id: unknown): id is number {
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0;
}

// Never recover an arbitrary URL, HTTP method or set of headers from storage.
// Older yp-send-later records have no owner and must never be replayed.
function requestFor(item: YpPendingSubmission) {
  const { kind, targetId, method, body } = item;
  if (!validId(targetId) || typeof body !== "string" || !body ||
      (item.groupId !== undefined && !validId(item.groupId)) ||
      (item.groupVoteLimit !== undefined && !validId(item.groupVoteLimit)) ||
      !["pending", "unconfirmed"].includes(item.status)) return;
  if (kind === "post" && method === "POST") {
    return { path: `/api/pending/posts/${targetId}`, type: "application/x-www-form-urlencoded" };
  }
  const payload = JSON.parse(body);
  if (kind === "point" && method === "POST" && validId(payload.postId)) {
    return { path: `/api/pending/points/${targetId}`, type: "application/json", postId: payload.postId };
  }
  if (kind === "vote" && (method === "POST" || method === "DELETE") &&
      payload.post_id === targetId && (payload.value === 1 || payload.value === -1)) {
    return { path: `/api/pending/posts/${targetId}/endorse`, type: "application/json", postId: targetId };
  }
  return undefined;
}

function destinationGroupId(item: YpPendingSubmission) {
  return item.kind === "vote" ? item.groupId : item.targetId;
}

function owner() {
  return window.appUser?.loggedIn() ? window.appUser.user?.id : undefined;
}

function validSettings(settings: unknown): settings is YpGroupConfiguration {
  return !!settings && typeof settings === "object" && !Array.isArray(settings) &&
    !("error" in settings && settings.error) && !("isError" in settings && settings.isError);
}

export function groupVoteLockName(ownerId: number, groupId: number) {
  return `${prefix}${ownerId}-group-${groupId}`;
}

// Legacy drafts predate the random revision field.
function draftToken(item: YpPendingSubmission) {
  return item.revision ?? `${item.key}:${item.createdAt}`;
}

// Other tabs can see the new unconfirmed revision while its request is
// still running. Without Web Locks, keep an empty database connection open
// for that revision. Deletion is blocked while the sender is alive. Closing
// the tab releases the connection, so an interrupted write remains reviewable
// without a timeout, heartbeat, or long-running read/write transaction.
const checkingAttempts = new Map<string, Promise<boolean>>();

function attemptName(id: string) {
  return prefix + "sending-" + id;
}

function attemptReleased(item: YpPendingSubmission) {
  if (item.status !== "unconfirmed" || !item.revision) return true;
  const name = attemptName(item.revision);
  const pending = checkingAttempts.get(name);
  if (pending) return pending;
  const request = indexedDB.deleteDatabase(name);
  const check = new Promise<boolean>((resolve, reject) => {
    request.onblocked = () => resolve(false);
    request.onerror = () => {
      checkingAttempts.delete(name);
      reject(request.error);
    };
    request.onsuccess = () => {
      checkingAttempts.delete(name);
      resolve(true);
    };
  });
  checkingAttempts.set(name, check);
  return check;
}

async function sendWithoutLocks(item: YpPendingSubmission, send: (id: string) => Promise<SendResult>): Promise<SendResult> {
  if (!await attemptReleased(item)) return "changed";
  const id = revision();
  const connection = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(attemptName(id));
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await send(id);
  } finally {
    connection.close();
    // Drain any blocked probes before another explicit review can start.
    // A cleanup error cannot change the outcome of the server request.
    try {
      const release = indexedDB.deleteDatabase(connection.name);
      await new Promise<void>(resolve => {
        release.onsuccess = release.onerror = release.onblocked = () => resolve();
      });
    } catch { /* storage disabled */ }
  }
}

// Both revision claims and delivery receipts must be visible to the next
// tab before we release the send. Store tokens only, never the draft body.
function editDraftStore(key: string, edit: (value: unknown, store: IDBObjectStore) => boolean) {
  return new Promise<boolean>((resolve, reject) => {
    const request = indexedDB.open(prefix + "edits", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("votes");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      try {
        const transaction = db.transaction("votes", "readwrite");
        const store = transaction.objectStore("votes");
        const read = store.get(key);
        let changed = false;
        transaction.oncomplete = () => resolve(changed);
        transaction.onabort = () => reject(transaction.error);
        read.onsuccess = () => {
          try {
            changed = edit(read.result, store);
          } catch (error) {
            transaction.abort();
            reject(error);
          }
        };
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

// A vote keeps its key even if its post moves to another group. Serialize
// every mutation of that key, including saves, independently of the longer
// group reservation held during a send. A new choice can still replace an
// in-flight vote without its confirmation erasing the replacement.
async function serializeDraftEdit(
  edit: () => boolean, previous: YpPendingSubmission | undefined, next?: YpPendingSubmission
) {
  const item = previous ?? next;
  if (!item) return false;
  if (navigator.locks) {
    return item.kind === "vote" ? navigator.locks.request(item.key + "-edit", edit) : edit();
  }
  // Other tabs can see stale localStorage. Record spent revisions within
  // the transaction, including the one superseded by a new vote.
  return editDraftStore("recent", (value, store) => {
    const recent: string[] = Array.isArray(value) ? value : [];
    let token = previous && draftToken(previous);
    if (token && recent.includes(token)) return false;
    if (!previous) {
      const raw = localStorage.getItem(item.key);
      if (raw) {
        try {
          const prior = JSON.parse(raw);
          if (prior?.key === item.key) token = draftToken(prior);
        } catch { /* a corrupt vote can still be replaced */ }
      }
    }
    if (!edit()) return false;
    if (token) {
      // A definite server rejection can restore a reviewed revision.
      const restored = next && draftToken(next);
      store.put([token, ...recent.filter(id => id !== restored)].slice(0, 128), "recent");
    }
    return true;
  });
}

function replaceDraft(item: YpPendingSubmission, next?: YpPendingSubmission, allowed?: () => boolean) {
  const edit = () => {
    if ((allowed && !allowed()) || localStorage.getItem(item.key) !== JSON.stringify(item)) return false;
    if (next) localStorage.setItem(item.key, JSON.stringify(next));
    else localStorage.removeItem(item.key);
    return true;
  };
  return serializeDraftEdit(edit, item, next);
}

// Once delivery is confirmed, a cleanup failure must never invite a retry.
// Keep only a receipt when the saved draft cannot be removed or retired.
const confirmedDrafts = new Set<string>();

function alreadyConfirmed(item: YpPendingSubmission) {
  if (item.status !== "unconfirmed" || !item.revision) return false;
  if (confirmedDrafts.has(item.revision)) return true;
  const key = prefix + "sent-" + item.revision;
  try {
    return (item.kind === "vote" && localStorage.getItem(key) === "1") || sessionStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function receivedConfirmation(token: string) {
  if (confirmedDrafts.has(token)) return;
  confirmedDrafts.add(token);
  document.dispatchEvent(new CustomEvent("yp-pending-changed"));
}

function deliveryChannel() {
  try {
    const channel = new BroadcastChannel(prefix + "delivered");
    channel.onmessage = event => {
      if (typeof event.data === "string") receivedConfirmation(event.data);
    };
    return channel;
  } catch {
    return undefined;
  }
}

const deliveries = deliveryChannel();

// An unconfirmed draft can survive a failed removal. Check when displaying
// it and again under the send reservation, including in a newly opened tab.
async function checkDelivery(item: YpPendingSubmission) {
  if (item.status !== "unconfirmed" || !item.revision) return false;
  if (alreadyConfirmed(item)) return true;
  const token = item.revision;
  const delivered = await editDraftStore("sent-" + token, value => value === true).catch(() => false);
  if (delivered) receivedConfirmation(token);
  return delivered || alreadyConfirmed(item);
}

async function forgetConfirmed(attempt: YpPendingSubmission) {
  try {
    await replaceDraft(attempt);
    return;
  } catch {
    // IndexedDB may have become unavailable during the request. Never
    // remove a reusable vote key outside the serialized edit.
  }
  try {
    if (localStorage.getItem(attempt.key) !== JSON.stringify(attempt)) return;
    if (attempt.kind === "vote") {
      localStorage.setItem(prefix + "sent-" + draftToken(attempt), "1");
      return;
    }
    try {
      localStorage.removeItem(attempt.key);
    } catch {
      // If removal alone fails, retire the body and its sendable revision.
      if (localStorage.getItem(attempt.key) === JSON.stringify(attempt)) localStorage.setItem(attempt.key, "{}");
    }
  } catch {
    // When local storage is read-only, protect the current tab, other
    // open tabs and later sessions before releasing the in-flight claim.
    const token = draftToken(attempt);
    confirmedDrafts.add(token);
    try { deliveries?.postMessage(token); } catch { /* unavailable channel */ }
    try { sessionStorage.setItem(prefix + "sent-" + token, "1"); } catch { /* private storage disabled */ }
    await editDraftStore("sent-" + token, (_, store) => {
      store.put(true, "sent-" + token);
      return true;
    }).catch(() => false);
  }
}

export interface OnlineGroupVote {
  settings: YpGroupConfiguration;
  active: () => boolean;
  lock?: Lock | null;
}

// Hold the same lock as pending submissions from the fresh allowance read
// through the confirmed write. A queued action may outlive its view or account.
export async function withOnlineGroupVote(
  { ownerId, groupId, postId, signal, current }: {
    ownerId: number; groupId: number; postId?: number; signal: AbortSignal; current: () => boolean;
  },
  submit: (reservation: OnlineGroupVote) => Promise<boolean>
) {
  const appUser = window.appUser;
  const account = appUser.user;
  const active = () => !signal.aborted && navigator.onLine && window.appUser === appUser &&
    appUser.user === account && account?.id === ownerId && current();
  const send = async (lock?: Lock | null) => {
    if (!active()) return false;
    const check = appUser.trackEndorsementChanges();
    let settings: YpGroupConfiguration;
    try {
      const [session, configuration] = await Promise.all([
        window.serverApi.isloggedin(),
        window.serverApi.getGroupConfiguration(groupId, true),
      ]);
      if (!active()) return false;
      if (session?.id !== ownerId || !Array.isArray(session.Endorsements) || !validSettings(configuration)) {
        throw new Error("Could not verify group vote allowance");
      }
      settings = configuration;
      appUser.reconcileEndorsements(session, postId, groupId, check.changed);
    } finally {
      check.stop();
    }
    return active() && submit({ settings, active, lock });
  };
  try {
    return navigator.locks
      ? await navigator.locks.request(groupVoteLockName(ownerId, groupId), { signal }, send)
      : await send();
  } catch (error) {
    if (signal.aborted) return false;
    throw error;
  }
}

export function checkIdeaSubmission(groupId: number, settings: unknown) {
  if (!validSettings(settings)) return "failed";
  if (!YpAccessHelpers.groupAcceptsPosts(settings)) return "closed";
  const limit = groupVoteLimit(settings.maxNumberOfGroupVotes);
  if (limit === undefined) return "failed";
  if (voteBlockedByLimit(0, 1, window.appUser.groupCurrentVoteCountIndex[groupId], limit)) return "limit";
  return undefined;
}

async function checkPoint(item: YpPendingSubmission, settings: unknown): Promise<SendResult | undefined> {
  if (!validSettings(settings)) return "failed";
  const { value, audioId, videoId } = JSON.parse(item.body);
  if (value !== 1 && value !== -1) return "failed";
  if (settings.hideDebate ||
      (audioId != null && settings.allowPointAudioUploads !== true) ||
      (videoId != null && settings.allowPointVideoUploads !== true) ||
      (value === 1 ? settings.hidePointFor : settings.hidePointAgainst)) return "closed";
  let isAdmin = false;
  if (settings.disableDebate && settings.allowAdminsToDebate === true) {
    // A draft can outlive the cached rights, or move to another group.
    const rights = await window.serverApi.getAdminRights();
    if (rights == null) return "failed";
    isAdmin = Array.isArray(rights.GroupAdmins) &&
      rights.GroupAdmins.some((group: YpCollectionData) => group.id === item.targetId);
  }
  return YpAccessHelpers.debateDisabled(settings, isAdmin) ? "closed" : undefined;
}

export function checkVote(
  item: Pick<YpPendingAction, "targetId" | "groupId" | "method">,
  value: number, settings: unknown, hasSnapshot = true
): SendResult | undefined {
  const existing = window.appUser.endorsementPostsIndex[item.targetId];
  if (item.method === "DELETE") {
    if (hasSnapshot && !existing?.value) return "recorded";
    if (existing && existing.value !== value) return "changed";
  } else if (existing?.value === value) return "recorded";

  // Only a verified configuration can authorize a write. A missing or null
  // limit in that configuration means the group is now unlimited.
  if (!item.groupId || !validSettings(settings)) return "failed";
  // Both endorsement routes require a literal true, including removals.
  if (settings.canVote !== true) return "closed";
  if (item.method === "DELETE") return;
  if (value === -1 && settings.hideDownVoteForPost) return "closed";
  const limit = groupVoteLimit(settings.maxNumberOfGroupVotes);
  if (limit === undefined) return "failed";
  const used = window.appUser.groupCurrentVoteCountIndex[item.groupId];
  if (voteBlockedByLimit(existing?.value ?? 0, value, used, limit)) return "limit";
  return undefined;
}

export class YpOffline extends YpCodeBase {
  private readonly sending = new Set<string>();
  private readonly checkedDeliveries = new Set<string>();
  // Cached debates can miss confirmation events. Keep only an ID per post,
  // never the argument text or media.
  private readonly sentPointIds = new Map<number, number>();

  lastSentPointId(postId: number) {
    return this.sentPointIds.get(postId);
  }

  // A confirmation may outlive the initiating composer. Notify live
  // debates and let cached ones detect a missed confirmation on reconnect.
  confirmPoint(postId: number, point: YpPointData) {
    this.sentPointIds.set(postId, point.id);
    this.fireGlobal("yp-update-points-for-post", { postId, point });
  }

  constructor() {
    super();
    window.addEventListener("online", () => {
      this.showToast(this.t("youAreOnline"));
      this.notify();
    });
    window.addEventListener("offline", () => {
      this.showToast(this.t("youAreNowOffline"));
      this.notify();
    });
    window.addEventListener("storage", ({ key }) => {
      if (!key || key.startsWith(prefix)) this.notify();
    });
  }

  private notify() {
    this.fireGlobal("yp-pending-changed");
  }

  private readItem(key: string, ownerId: number): YpPendingSubmission | undefined {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return;
      const item: YpPendingSubmission = JSON.parse(raw);
      if (item?.ownerId === ownerId && item.key === key && !alreadyConfirmed(item) &&
          typeof item.summary === "string" &&
          Number.isFinite(item.createdAt) && requestFor(item)) {
        if (item.status === "unconfirmed" && item.revision && !this.checkedDeliveries.has(item.revision)) {
          this.checkedDeliveries.add(item.revision);
          void checkDelivery(item);
        }
        return item;
      }
    } catch {
      // A corrupt record or unavailable storage must not block other actions.
    }
    return undefined;
  }

  // Vote revisions have a stable per-account key. Checking one before and
  // after a reservation should not deserialize every saved idea and argument.
  pendingVote(postId: number) {
    const id = owner();
    if (!validId(id) || !validId(postId)) return;
    const item = this.readItem(`${prefix}${id}-vote-${postId}`, id);
    return item?.kind === "vote" && item.targetId === postId ? item : undefined;
  }

  pending(): YpPendingSubmission[] {
    const id = owner();
    if (!validId(id)) return [];
    const items: YpPendingSubmission[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(`${prefix}${id}-`)) continue;
        const item = this.readItem(key, id);
        if (item) items.push(item);
      }
    } catch {
      // Storage may be unavailable in a private tab.
    }
    return items.sort((a, b) => a.createdAt - b.createdAt);
  }

  // Ideas and arguments have unique keys and are saved synchronously.
  // Callers saving votes must await the result before reporting success.
  save(action: YpPendingAction & { kind: "post" | "point" }, ownerId: number): boolean;
  save(action: YpPendingAction, ownerId: number): boolean | Promise<boolean>;
  save(action: YpPendingAction, ownerId: number) {
    if (!validId(ownerId) || ownerId !== owner()) return false;
    try {
      const id = action.kind === "vote" ? action.targetId : revision();
      const key = `${prefix}${ownerId}-${action.kind}-${id}`;
      const item: YpPendingSubmission = {
        ...action, ownerId, key, createdAt: Date.now(), status: "pending", revision: revision(),
      };
      if (!requestFor(item) || this.sending.has(key)) return false;
      if (item.kind === "vote") return this.saveVote(item);
      localStorage.setItem(key, JSON.stringify(item));
    } catch {
      return false;
    }
    this.notify();
    return true;
  }

  private async saveVote(item: YpPendingSubmission) {
    const saved = await serializeDraftEdit(() => {
      if (owner() !== item.ownerId || this.sending.has(item.key)) return false;
      localStorage.setItem(item.key, JSON.stringify(item));
      return true;
    }, undefined, item).catch(() => false);
    if (saved) this.notify();
    return saved;
  }

  private isCurrent(item: YpPendingSubmission) {
    return owner() === item.ownerId &&
      item.key.startsWith(`${prefix}${item.ownerId}-`) &&
      localStorage.getItem(item.key) === JSON.stringify(item);
  }

  private lockName(item: YpPendingSubmission) {
    // Creating an idea also spends a positive vote for its author.
    const groupId = destinationGroupId(item);
    return item.kind !== "point" && groupId
      ? groupVoteLockName(item.ownerId, groupId) : item.key;
  }

  async discard(item: YpPendingSubmission, heldLock?: Lock | null): Promise<boolean> {
    const remove = async () => {
      const removed = await replaceDraft(item, undefined,
        () => this.isCurrent(item) && !this.sending.has(item.key));
      if (removed) this.notify();
      return removed;
    };
    try {
      // A confirmed online vote can clear its exact revision before handing
      // the group lock to the next tab. Manual discards never wait behind a send.
      const name = this.lockName(item);
      if (!navigator.locks) return await attemptReleased(item) && await remove();
      if (heldLock?.name === name) return await remove();
      return await navigator.locks.request(name, { ifAvailable: true },
        lock => !!lock && remove());
    } catch {
      return false;
    }
  }

  async send(item: YpPendingSubmission): Promise<SendResult> {
    if (this.sending.has(item.key) || alreadyConfirmed(item)) return "changed";
    // A limit may have been introduced since this vote was saved.
    const release = item.kind === "point" ? undefined :
      claimVote(item.ownerId, item.kind === "vote" ? item.targetId : undefined, destinationGroupId(item));
    if (item.kind !== "point" && !release) return "changed";
    this.sending.add(item.key);
    try {
      // Re-check the exact reviewed version after acquiring a cross-tab lock.
      if (navigator.locks) {
        return await navigator.locks.request(this.lockName(item), () => this.sendReviewed(item));
      }
      if (!this.isCurrent(item)) return "changed";
      return await sendWithoutLocks(item, id => this.sendReviewed(item, id));
    } catch {
      return "failed";
    } finally {
      release?.();
      this.sending.delete(item.key);
      this.notify();
    }
  }

  private async sendReviewed(item: YpPendingSubmission, attemptId = revision()): Promise<SendResult> {
    const request = requestFor(item);
    if (!request || !navigator.onLine || !this.isCurrent(item)) return "changed";
    if (item.status === "unconfirmed" && await checkDelivery(item)) return "changed";
    const appUser = window.appUser;
    const account = appUser.user;
    const stale = (reviewed = item) => {
      if (owner() !== item.ownerId || appUser.user !== account) return "account";
      if (!navigator.onLine || !this.isCurrent(reviewed)) return "changed";
      return undefined;
    };
    const groupId = destinationGroupId(item);
    let destinationPost: YpPostData | undefined;
    const checkDestination = async (reviewed: YpPendingSubmission): Promise<SendResult | undefined> => {
      if (!request.postId) return;
      const post = await window.serverApi.getPost(request.postId, true);
      const reason = stale(reviewed);
      if (reason) return reason;
      if (post?.id !== request.postId || post.error || post.isError || !validId(post.group_id) ||
          (post.Group?.id != null && post.Group.id !== post.group_id)) return "failed";
      destinationPost = post;
      if (groupId && groupId !== post.group_id) {
        // The user reviewed the previous destination. Retain the body and
        // any uncertain-delivery warning, and acquire fresh locks on retry.
        const moved: YpPendingSubmission = {
          ...reviewed, revision: revision(), groupVoteLimit: undefined,
          ...(item.kind === "point" ? { targetId: post.group_id } : { groupId: post.group_id }),
          groupName: post.Group?.name, movedToGroup: undefined,
        };
        await replaceDraft(reviewed, moved, () => !stale(reviewed));
        return "changed";
      }
      return undefined;
    };
    const check = item.kind === "point" ? undefined : appUser.trackEndorsementChanges();
    try {
      const user = await window.serverApi.isloggedin();
      if (user?.id !== item.ownerId) return "account";
      const destination = await checkDestination(item);
      if (destination) return destination;
      const settings = groupId ? await window.serverApi.getGroupConfiguration(groupId, true) : undefined;
      const reason = stale();
      if (reason) return reason;
      if (check) {
        const postId = item.kind === "vote" ? item.targetId : undefined;
        appUser.reconcileEndorsements(user, postId, item.groupId, check.changed);
      }
      const restriction = item.kind === "post" ? checkIdeaSubmission(item.targetId, settings)
        : item.kind === "point" ? await checkPoint(item, settings)
        : checkVote(item, JSON.parse(item.body).value, settings, !!user.Endorsements);
      // Other voters may have changed the totals while this user's own
      // selection stayed the same. Start the delta from the fresh post.
      if (item.kind === "vote" && groupId) {
        if (!applyVoteTotals(destinationPost ?? null, item.targetId, groupId)) window.appGlobals.groupNeedsRefresh = true;
      }
      if (restriction) return restriction;
    } finally {
      check?.stop();
    }

    // A lost response (or closed tab) can leave the outcome unknown. Never
    // automatically retry a write. Persist that warning before starting it.
    const baseline = item.kind === "vote" && groupId ? captureVoteBaseline(item.targetId, groupId) : undefined;
    const attempt: YpPendingSubmission = { ...item, status: "unconfirmed", revision: attemptId };
    if (!await replaceDraft(item, attempt, () => !stale())) return stale() ?? "changed";
    const response = await fetch(request.path, {
      method: item.method,
      headers: {
        Accept: "application/json",
        "Content-Type": request.type,
        ...submissionHeaders(item.ownerId, request.postId ? groupId : undefined),
      },
      body: item.body,
      redirect: "error",
    });
    if (!response.redirected && (response.status === 412 || response.status === 409)) {
      const code = (await response.json())?.code;
      const accountChanged = response.status === 412 && code === "PENDING_OWNER_MISMATCH";
      const moved = response.status === 409 && request.postId && code === "PENDING_GROUP_CHANGED";
      const voteChanged = response.status === 409 && item.kind === "vote" &&
        item.method === "DELETE" && code === "PENDING_VOTE_CHANGED";
      const limitReached = response.status === 409 && item.kind !== "point" && code === "GROUP_VOTE_LIMIT";
      const closed = response.status === 409 && (
        (item.kind === "post" && code === "GROUP_POSTS_CLOSED") ||
        (item.kind === "point" && code === "GROUP_DEBATE_CLOSED") ||
        (item.kind === "vote" && code === "GROUP_VOTING_CLOSED")
      );
      if (accountChanged || moved || voteChanged || limitReached || closed) {
        // These rejections precede persistence. Restore any earlier uncertainty
        // without overwriting a newer draft or automatically retrying the write.
        const restored = moved ? { ...item, revision: revision() } : item;
        if (await replaceDraft(attempt, restored) && moved && !stale(restored)) {
          // Only a fresh, authorized read may supply the new destination.
          await checkDestination(restored).catch(() => undefined);
        }
        if (closed) return "closed";
        return accountChanged ? "account" : limitReached ? "limit" : "changed";
      }
    }
    if (!response.ok || response.redirected) return "failed";
    const result = await response.json();
    const vote = item.kind === "vote";
    const expected = item.method === "DELETE" ? 0 : vote ? JSON.parse(item.body).value : undefined;
    if (!result || result.isError || result.error ||
        (result.user_id != null && Number(result.user_id) !== item.ownerId) ||
        (vote ? !isConfirmedVote(result, item.targetId, expected, item.ownerId)
          : !validId(result.id) || (result.group_id != null && Number(result.group_id) !== item.targetId)) ||
        (item.kind === "point" && result.post_id != null &&
          Number(result.post_id) !== request.postId)) return "failed";

    // Another tab may have superseded this vote while the server was working.
    await forgetConfirmed(attempt);
    if (owner() === item.ownerId) {
      if (baseline) await confirmVote(result, baseline);
      if (item.kind === "post") registerAuthorEndorsement(result, item.targetId);
      if (item.kind === "point" && request.postId) {
        this.confirmPoint(request.postId, result);
      }
      window.appGlobals.groupNeedsRefresh = true;
      if (!vote && window.appGlobals.currentGroup?.id === item.targetId) {
        this.fireGlobal("yp-refresh-group");
      }
    }
    return "sent";
  }
}
