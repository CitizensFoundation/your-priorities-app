import type { YpCurrentPostListRequest } from "../yp-app/YpCache.js";

export function postsPageUrl(request: YpCurrentPostListRequest, offset: number) {
  const params = new URLSearchParams({ offset: String(offset) });
  if (request.randomSeed !== undefined) params.set("randomSeed", String(request.randomSeed));
  return `${request.urlWithoutOffset}?${params}`;
}

export function isPostsPage(page: YpPostsInfoInterface | void): page is YpPostsInfoInterface {
  return !!page && Array.isArray(page.posts) &&
    Number.isSafeInteger(page.totalPostsCount) && page.totalPostsCount >= 0;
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
