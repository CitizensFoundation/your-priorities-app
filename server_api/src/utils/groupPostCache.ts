import { randomUUID } from "node:crypto";
import type db from "../models/index.cjs";
import log from "./loggerTs.js";

interface PageCache {
  readonly isReady: boolean;
  mGet(keys: string[]): Promise<(string | null)[]>;
  set(
    key: string,
    value: string,
    options: {
      expiration: { type: "EX"; value: number };
      condition?: "NX";
    },
  ): Promise<string | null>;
  del(key: string): Promise<number>;
}

type PostsPage = { posts: unknown[]; totalPostsCount: number };
type GroupId = string | number;

function groupKey(groupId: GroupId) {
  return `cache:posts:{${Number(groupId)}}`;
}

// Each page includes the group version seen BEFORE querying the database.
// Deleting one key invalidates all variants, including fills still in flight.
export async function invalidateGroupPosts(cache: PageCache, groupId: GroupId) {
  // A completed write must not wait in Redis's offline queue for a reconnect.
  if (!cache.isReady) throw new Error("Group posts cache is disconnected");
  await cache.del(groupKey(groupId));
}

// A ranked page can omit a recently confirmed argument. Read the same
// published sides as the page, without loading its rows or using a cached page.
export function countPublishedPoints(
  models: Pick<typeof db, "Point">,
  postId: number,
) {
  return models.Point.count({
    where: { post_id: postId, status: "published", value: [1, -1] },
  });
}

// Counters commit with the contribution. Invalidate afterwards, including
// idempotent votes that might repair a prior failed cache invalidation.
export async function commitGroupWrite<T>(
  cache: PageCache,
  groupId: number,
  write: () => Promise<T>,
  warn: (error: unknown, groupId: number) => void = (error, groupId) =>
    log.warn("Could not invalidate group posts", { error, groupId }),
): Promise<T> {
  const result = await write();
  if (result == null) return result;
  try {
    await invalidateGroupPosts(cache, groupId);
  } catch (err) {
    // The client must not retry a committed write on a Redis failure.
    warn(err, groupId);
  }
  return result;
}

export async function readGroupPostsPage(
  cache: PageCache,
  groupId: GroupId,
  variant: readonly (string | undefined)[],
): Promise<{ page?: PostsPage; save?: (page: PostsPage) => Promise<void> }> {
  if (!cache.isReady) return {};
  const key = groupKey(groupId);
  const pageKey = `${key}:${JSON.stringify(variant)}`;
  const [current, raw] = await cache.mGet([key, pageKey]);
  if (current && raw) {
    const entry = JSON.parse(raw);
    if (entry.version === current) return { page: entry.page };
  }

  const configured = Number(process.env.POSTS_CACHE_TTL);
  const ttl =
    Number.isSafeInteger(configured) && configured > 0 ? configured : 3;
  const version = current ?? randomUUID();
  if (!current) {
    // Never reuse an expired or evicted version. If another reader opened
    // the cache first, let it fill the page instead of racing its write.
    const created = await cache.set(key, version, {
      condition: "NX",
      expiration: { type: "EX", value: ttl * 2 },
    });
    if (!created) return {};
  }
  return {
    async save(page) {
      if (!cache.isReady) return;
      await cache.set(pageKey, JSON.stringify({ version, page }), {
        expiration: { type: "EX", value: ttl },
      });
    },
  };
}
