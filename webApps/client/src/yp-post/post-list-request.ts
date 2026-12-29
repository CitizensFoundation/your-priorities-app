import { readVoteTotals } from "./endorsement.js";
import { mergePostRatings, type YpCurrentPostListRequest } from "../yp-app/YpCache.js";

export function postsPageUrl(request: YpCurrentPostListRequest, offset: number) {
  const params = new URLSearchParams({ offset: String(offset) });
  if (request.randomSeed !== undefined) params.set("randomSeed", String(request.randomSeed));
  return `${request.urlWithoutOffset}?${params}`;
}

export function isPostsPage(page: YpPostsInfoInterface | void): page is YpPostsInfoInterface {
  return !!page && Array.isArray(page.posts) &&
    Number.isSafeInteger(page.totalPostsCount) && page.totalPostsCount >= 0;
}

// An in-flight page can predate the vote confirmation and its cache
// invalidation. Refresh only affected rows, without replacing their list data.
export async function loadPostsPage(
  request: YpCurrentPostListRequest, offset: number, groupId: number, signal?: AbortSignal
) {
  const changed = new Set<number>();
  const confirmed = (event: Event) => changed.add((event as CustomEvent<{ postId: number }>).detail.postId);
  // A ratings event follows a fresh aggregate read. Keep just that field,
  // including an explicit removal, while the page and vote reads finish.
  const ratings = new Map<number, YpPostRatingsData[] | undefined>();
  const rated = (event: Event) => {
    const id = (event as CustomEvent<number>).detail;
    const post = window.appGlobals.cache.getPostFromCache(id);
    if (post) ratings.set(id, post.public_data?.ratings);
  };
  // A cached debate can finish submitting an argument while this page is
  // loading. The event carries the absolute count, including a return to zero.
  const debateCounts = new Map<number, number>();
  const debated = (event: Event) => {
    const { postId, count } = (event as CustomEvent<{ postId: number; count: number }>).detail;
    if (Number.isSafeInteger(count) && count >= 0) debateCounts.set(postId, count);
  };
  document.addEventListener("yp-debate-info", debated, { signal });
  document.addEventListener("yp-vote-confirmed", confirmed, { signal });
  document.addEventListener("yp-post-ratings-updated", rated, { signal });
  try {
    const page = await window.serverApi.getGroupPosts(postsPageUrl(request, offset), signal);
    if (signal?.aborted || !isPostsPage(page)) return;
    // Keep listening through the reads. Another confirmation can supersede
    // one of them before its result is ready.
    while (changed.size) {
      const rows = page.posts.filter(post => changed.has(post.id));
      changed.clear();
      if (!rows.length) break;
      const valid = await Promise.all(rows.map(async post => {
        const fresh = await window.serverApi.getPost(post.id, true).catch(() => null);
        if (signal?.aborted || changed.has(post.id)) return true;
        const totals = readVoteTotals(fresh, post.id, post.group_id ?? groupId);
        if (!totals) return false;
        Object.assign(post, totals);
        return true;
      }));
      if (signal?.aborted || valid.includes(false)) return;
    }
    for (const post of page.posts) {
      const count = debateCounts.get(post.id);
      if (count !== undefined) post.counter_points = count;
      if (ratings.has(post.id)) mergePostRatings(post, ratings.get(post.id));
    }
    return page;
  } finally {
    document.removeEventListener("yp-debate-info", debated);
    document.removeEventListener("yp-vote-confirmed", confirmed);
    document.removeEventListener("yp-post-ratings-updated", rated);
  }
}

// The API offset counts raw rows. A changing result set can repeat a boundary
// row. Keep the first copy without requesting that same page again.
export function mergePosts(posts: YpPostData[], next: YpPostData[]) {
  const ids = new Set(posts.map(post => post.id));
  const result = [...posts];
  for (const post of next) {
    if (!ids.has(post.id)) {
      ids.add(post.id);
      result.push(post);
    }
  }
  return result;
}
