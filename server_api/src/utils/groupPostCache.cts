import { randomUUID } from "node:crypto";
import type db from "../models/index.cjs";

interface PageCache {
  readonly isReady: boolean;
  mGet(keys: string[]): Promise<(string | null)[]>;
  set(key: string, value: string, options: {
    expiration: { type: "EX"; value: number }; condition?: "NX";
  }): Promise<string | null>;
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
export function countPublishedPoints(models: Pick<typeof db, "Point">, postId: number) {
  return models.Point.count({ where: { post_id: postId, status: "published", value: [1, -1] } });
}

// The point is already saved. Finish its count and invalidate every page
// before confirmation, without prompting a duplicate submission on a cache error.
export async function countNewPoint(
  post: { group_id: number; increment(key: "counter_points"): Promise<unknown> },
  cache: PageCache,
  onError: (err: unknown, groupId: number, step: "count" | "invalidate") => void
) {
  try {
    await post.increment("counter_points");
  } catch (err) {
    // The database may have applied the increment before losing the reply.
    // Never repeat the write or leave a cached page on the old count.
    onError(err, post.group_id, "count");
  }
  try {
    await invalidateGroupPosts(cache, post.group_id);
  } catch (err) {
    onError(err, post.group_id, "invalidate");
  }
}

export async function readGroupPostsPage(
  cache: PageCache, groupId: GroupId, variant: readonly (string | undefined)[]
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
  const ttl = Number.isSafeInteger(configured) && configured > 0 ? configured : 3;
  const version = current ?? randomUUID();
  if (!current) {
    // Never reuse an expired or evicted version. If another reader opened
    // the cache first, let it fill the page instead of racing its write.
    const created = await cache.set(key, version, {
      condition: "NX", expiration: { type: "EX", value: ttl * 2 },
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
