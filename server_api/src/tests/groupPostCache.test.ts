import assert from "node:assert/strict";
import { test } from "node:test";
import { invalidateGroupPosts, readGroupPostsPage } from "../utils/groupPostCache.cjs";

function pageCache() {
  const entries = new Map<string, string>();
  const cache: Parameters<typeof readGroupPostsPage>[0] = {
    isReady: true,
    async mGet(keys) { return keys.map(key => entries.get(key) ?? null); },
    async set(key, value, options) {
      assert.ok(options.expiration.value > 0, "all keys must expire");
      if (options.condition === "NX" && entries.has(key)) return null;
      entries.set(key, value);
      return "OK";
    },
    async del(key) { return Number(entries.delete(key)); },
  };
  return cache;
}

const newest = ["newest", "null", "open", "0", undefined];
const original = { posts: [{ id: 41 }], totalPostsCount: 1 };
const updated = { posts: [{ id: 42 }, { id: 41 }], totalPostsCount: 2 };

test("creating an idea invalidates all group pages and counts but leaves other groups cached", async () => {
  const cache = pageCache();
  const variants = [
    newest,
    ["newest", "null", "open", "20", undefined],
    ["top", "1", "successful", "0", undefined],
    ["random", "null", "open", "0", "seed-a"],
    ["random", "null", "open", "0", "seed-b"],
  ];
  for (const variant of variants) {
    const miss = await readGroupPostsPage(cache, "3", variant);
    assert.equal(miss.page, undefined);
    await miss.save!(original);
    assert.deepEqual((await readGroupPostsPage(cache, 3, variant)).page, original);
  }
  await (await readGroupPostsPage(cache, 4, newest)).save!(original);

  await invalidateGroupPosts(cache, 3);
  for (const variant of variants) {
    assert.equal((await readGroupPostsPage(cache, 3, variant)).page, undefined);
  }
  assert.deepEqual((await readGroupPostsPage(cache, 4, newest)).page, original);
});

test("a slow pre-creation query cannot restore a stale page after a new cache fill", async () => {
  const cache = pageCache();
  const slow = await readGroupPostsPage(cache, 3, newest);
  await invalidateGroupPosts(cache, "3");
  await (await readGroupPostsPage(cache, 3, newest)).save!(updated);
  await slow.save!(original);

  const current = await readGroupPostsPage(cache, 3, newest);
  assert.notDeepEqual(current.page, original);
  if (current.save) await current.save(updated);
  assert.deepEqual((await readGroupPostsPage(cache, 3, newest)).page, updated);
});

test("a late fill cannot be served when the group version no longer exists", async () => {
  const cache = pageCache();
  const slow = await readGroupPostsPage(cache, 3, newest);
  await invalidateGroupPosts(cache, 3);
  await slow.save!(original);
  assert.equal((await readGroupPostsPage(cache, 3, newest)).page, undefined);
});

test("concurrent first reads share one group version", async () => {
  const cache = pageCache();
  const misses = await Promise.all([readGroupPostsPage(cache, 3, newest), readGroupPostsPage(cache, 3, newest)]);
  const fills = misses.filter(result => result.save);
  assert.equal(fills.length, 1);
  await fills[0].save!(original);
  assert.deepEqual((await readGroupPostsPage(cache, 3, newest)).page, original);
});

test("disconnected Redis does not queue requests behind a pending reconnect", async () => {
  const cache = { ...pageCache(), isReady: false };
  assert.deepEqual(await readGroupPostsPage(cache, 3, newest), {});
  await assert.rejects(invalidateGroupPosts(cache, 3), /disconnected/);
});
