import { expect, fixture, fixtureCleanup, html, waitUntil } from "@open-wc/testing/pure";
import { YpCache } from "../../src/yp-app/YpCache.js";
import { YpServerApi } from "../../src/common/YpServerApi.js";
import "../../src/yp-post/yp-post-map.js";
import type { YpPostMap } from "../../src/yp-post/yp-post-map.js";
import { YpPostsList } from "../../src/yp-post/yp-posts-list.js";
import type { YpPostsFilter } from "../../src/yp-post/yp-posts-filter.js";
import type { MdOutlinedSelect } from "@material/web/select/outlined-select.js";

class SearchList extends YpPostsList {
  // Exercise the real search, virtualizer and filter, with deterministic page requests.
  override scrollEvent() {}
  override renderPostItem(post: YpPostData) { return html`<p>${post.name}</p>`; }
}
customElements.define("yp-search-list-test", SearchList);

interface RequestEntry {
  url: string;
  signal?: AbortSignal;
  reply: (page: YpPostsInfoInterface | YpCategoriesCountInfo | null) => void;
}

const requests: RequestEntry[] = [];
const delayed = (url: string, signal?: AbortSignal) =>
  new Promise(resolve => requests.push({ url, signal, reply: resolve }));

function page(ids: number[], total = ids.length): YpPostsInfoInterface {
  return { posts: ids.map(id => ({ id, name: "Idea " + id }) as YpPostData), totalPostsCount: total };
}

function group(id = 1, categories: number[] = []) {
  return {
    id, configuration: {}, Categories: categories.map(id => ({ id, name: "Area / " + id })),
  } as YpGroupData;
}

function counts(id: number): YpCategoriesCountInfo {
  return { categoriesCount: [{ category_id: id, count: id }], allPostCount: id };
}

async function list(data = group()) {
  const result = await fixture<SearchList>(html`<yp-search-list-test .group=${data}></yp-search-list-test>`);
  await result.updateComplete;
  return result;
}

beforeEach(() => {
  requests.length = 0;
  window.appGlobals = {
    theme: {}, locale: "en", originalQueryParameters: {}, activity() {},
    i18nTranslation: { t: (k: string) => k },
  } as unknown as typeof window.appGlobals;
  window.appGlobals.cache = new YpCache();
  window.serverApi = new YpServerApi();
  window.serverApi.getGroupPosts = delayed;
  window.serverApi.getCategoriesCount = (id, status, signal) => delayed("counts/" + id + "/" + status, signal);
});

afterEach(() => fixtureCleanup());

it("reconciles votes confirmed while list rows are loading without replacing other row data", async () => {
  const el = await list();
  const reads: [number, boolean][] = [];
  const confirm = (postId: number) =>
    document.dispatchEvent(new CustomEvent("yp-vote-confirmed", { detail: { postId } }));
  window.serverApi.getPost = async (id, fresh) => {
    reads.push([id, !!fresh]);
    if (reads.length === 1) confirm(id); // A second vote overtakes the first read.
    return { id, group_id: 1, name: "Detail", counter_points: 0,
      counter_endorsements_up: reads.length === 1 ? 5 : 4, counter_endorsements_down: 2 };
  };
  confirm(8);
  confirm(9);
  const rows = page([8, 10], 4);
  Object.assign(rows.posts[0], { group_id: 1, counter_points: 3, counter_endorsements_up: 3, counter_endorsements_down: 1 });
  requests[0].reply(rows);
  await waitUntil(() => !!el.posts);
  expect(reads).to.eql([[8, true], [8, true]]);
  const fresh = el.posts![0];
  expect([fresh.name, fresh.counter_points, fresh.counter_endorsements_up, fresh.counter_endorsements_down])
    .to.eql(["Idea 8", 3, 4, 2]);
  expect(window.appGlobals.cache.currentPostListForGroup[1][0]).to.equal(fresh);
  expect(window.appGlobals.cache.postItemsCache[8]).to.equal(fresh);
  const loading = el._loadMoreData();
  confirm(11);
  requests.at(-1)!.reply(page([11, 12]));
  await loading;
  expect(el.posts![2].counter_endorsements_up).to.equal(4);
  expect(reads).to.eql([[8, true], [8, true], [11, true]]);
});

it("keeps the latest debate count during initial loading, vote reads and pagination", async () => {
  const el = await list();
  const count = (postId: number, value: number) =>
    document.dispatchEvent(new CustomEvent("yp-debate-info", { detail: { postId, count: value } }));
  const first = page([8, 9, 10], 4);
  for (const row of first.posts) row.counter_points = 3;
  count(8, 4);
  count(9, 0);
  count(18, 22);
  window.serverApi.getPost = async id => {
    count(8, 5);
    return { id, group_id: 1, counter_points: 2, counter_endorsements_up: 7, counter_endorsements_down: 0 };
  };
  document.dispatchEvent(new CustomEvent("yp-vote-confirmed", { detail: { postId: 8 } }));
  requests[0].reply(first);
  await waitUntil(() => !!el.posts);
  expect(el.posts!.map(row => row.counter_points)).to.eql([5, 0, 3]);
  expect(el.posts![0].counter_endorsements_up).to.equal(7);
  expect(window.appGlobals.cache.currentPostListForGroup[1][0].counter_points).to.equal(5);
  expect(window.appGlobals.cache.postItemsCache[9].counter_points).to.equal(0);
  const more = el._loadMoreData();
  count(11, 1);
  requests.at(-1)!.reply(page([11]));
  await more;
  expect(el.posts![3].counter_points).to.equal(1);
});

it("keeps rating changes and removals that arrive before a sorted page, including during vote reconciliation", async () => {
  const el = await list();
  const original = page([8, 9]);
  for (const post of original.posts) post.group_id = 1;
  requests[0].reply(original);
  await waitUntil(() => el.posts?.length === 2);
  const cache = window.appGlobals.cache;
  const [first, second] = original.posts;
  const rate = (post: YpPostData, score?: number) => cache.updatePostRatings(post, {
    ...post, public_data: { ratings: score === undefined ? undefined : [{ count: 1, averageRating: score }] },
  } as YpPostData);
  el.filter = "top";
  await el.updateComplete;
  rate(first, 3);
  rate(second);
  const later = page([9, 8, 10]);
  for (const post of later.posts) Object.assign(post, { group_id: 1, counter_points: 8,
    public_data: { tags: "latest", ratings: [{ count: 2, averageRating: 1 }] } });
  window.serverApi.getPost = async id => {
    rate(first, 5);
    return { id, group_id: 1, counter_endorsements_up: 7, counter_endorsements_down: 0 };
  };
  document.dispatchEvent(new CustomEvent("yp-vote-confirmed", { detail: { postId: 8 } }));
  requests[1].reply(later);
  await waitUntil(() => el.posts?.length === 3);
  const [cleared, rated, untouched] = el.posts!;
  expect(cleared.public_data?.ratings).to.equal(undefined);
  expect(rated.public_data?.ratings).to.eql([{ count: 1, averageRating: 5 }]);
  expect(untouched.public_data?.ratings).to.eql([{ count: 2, averageRating: 1 }]);
  expect([rated.counter_endorsements_up, rated.counter_points, rated.public_data?.tags]).to.eql([7, 8, "latest"]);
  expect(cache.currentPostListForGroup[1][1]).to.equal(rated);
  expect(cache.getPostFromCache(8).public_data?.ratings).to.eql(rated.public_data?.ratings);
});

it("offers a page retry instead of installing a stale vote count when reconciliation fails", async () => {
  const el = await list();
  window.serverApi.getPost = async () => null;
  document.dispatchEvent(new CustomEvent("yp-vote-confirmed", { detail: { postId: 7 } }));
  requests[0].reply(page([7]));
  await waitUntil(() => !!el.posts || !!el.$$("[role=alert]"));
  expect(el.posts).to.equal(undefined);
  expect(window.appGlobals.cache.postItemsCache[7]).to.equal(undefined);
  el.$$("[role=alert] md-text-button")!.click();
  expect(requests.at(-1)!.url).to.match(/offset=0$/);
  requests.at(-1)!.reply(page([7]));
  await waitUntil(() => !!el.posts);
});

it("ignores out-of-order and superseded results even when the transport ignores abort", async () => {
  const el = await list();
  const totals: unknown[] = [];
  el.addEventListener("yp-post-count", e => totals.push((e as CustomEvent).detail));
  expect(requests[0].url).to.equal("/api/groups/1/posts/newest/null/open?offset=0");
  const field = el.shadowRoot!.querySelector<HTMLInputElement>("#searchInput")!;
  field.value = "  tré / hús?x=1&b#  ";
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await el.updateComplete;
  expect(requests[0].signal?.aborted).to.be.true;
  expect(requests[1].url).to.equal("/api/groups/1/search/tr%C3%A9%20%2F%20h%C3%BAs%3Fx%3D1%26b%23?offset=0");
  field.value = "lighting";
  el._search();
  await el.updateComplete;
  expect(requests[1].signal?.aborted).to.be.true;
  const latest = requests[2];
  latest.reply(page([7]));
  await waitUntil(() => el.postsCount === 1);
  requests[1].reply(page([2, 3]));
  requests[0].reply(page([1]));
  await Promise.resolve();
  expect(el.posts?.map(post => post.id)).to.eql([7]);
  expect(totals).to.eql([{ type: "open", count: undefined }]);
  const cache = window.appGlobals.cache;
  expect(cache.currentPostListForGroup[1]).to.eql(el.posts);
  expect(cache.getPostCountsForGroup(1)).to.equal(1);
  expect(cache.getCurrentPostListRequestForGroup(1)?.urlWithoutOffset).to.equal("/api/groups/1/search/lighting");
  expect(Object.keys(cache.postItemsCache)).to.eql(["7"]);
});

it("replaces a stale group and filter, and never hides controls after an empty result", async () => {
  const el = await list();
  el.searchingFor = "trees";
  await el.updateComplete;
  el.group = group(8);
  await el.updateComplete;
  expect(el.searchingFor).to.be.undefined;
  el.filter = "top";
  await el.updateComplete;
  el.categoryId = 4;
  await el.updateComplete;
  expect(requests.at(-1)!.url).to.equal("/api/groups/8/posts/top/4/open?offset=0");
  el.searchingFor = "nothing";
  await el.updateComplete;
  const latest = requests.at(-1)!;
  for (const item of requests.slice(0, -1)) {
    expect(item.signal?.aborted).to.be.true;
    item.reply(page([88]));
  }
  latest.reply(page([]));
  await waitUntil(() => el.noPosts);
  expect(el.shadowRoot!.textContent).to.include("noMatchingIdeas");
  expect(el.shadowRoot!.querySelector<HTMLElement>(".searchContainer")?.hidden).to.be.false;
  expect(window.appGlobals.cache.currentPostListForGroup[1]).to.be.undefined;
  expect(window.appGlobals.cache.currentPostListForGroup[8]).to.eql([]);
  el.shadowRoot!.querySelector<HTMLElement>(".clear-search-trigger")!.click();
  await el.updateComplete;
  expect(requests.at(-1)!.url).to.equal("/api/groups/8/posts/top/4/open?offset=0");
});

it("adopts updated rating data from an equally long list when the group reconnects", async () => {
  const el = await list();
  requests[0].reply(page([1, 2], 4));
  await waitUntil(() => el.moreToLoad);
  const cache = window.appGlobals.cache;
  const request = cache.getCurrentPostListRequestForGroup(1)!;
  const posts = cache.currentPostListForGroup[1];
  const parent = el.parentElement!;
  // A reconnected list can hold a separate array.
  el.posts = [...posts];
  let finish!: (post: YpPostData) => void;
  window.serverApi.getPost = () => new Promise(resolve => { finish = resolve; });
  const old = el._refreshPost(new CustomEvent("refresh", { detail: { id: 1 } }));
  el.remove();
  const updated = { ...posts[0], name: "Refreshed", group_id: 1 };
  cache.updatePostInCache(updated);
  parent.append(el);
  await el.updateComplete;
  finish({ ...posts[0], name: "Old rating", group_id: 1 });
  await old;
  expect(cache.getPostFromCache(1)).to.equal(updated);
  expect(el.posts?.[0]).to.equal(updated);
  expect(cache.getCurrentPostListRequestForGroup(1)).to.equal(request);
  expect(request.nextOffset).to.equal(2);
  expect(el.moreToLoad).to.equal(true);
});

it("updates a rating shared with an open post while its list is detached", async () => {
  const el = await list();
  const data = page([1, 2], 4);
  const current = data.posts[0];
  Object.assign(current, { group_id: 1, counter_points: 3, public_data: { tags: "keep" } });
  requests[0].reply(data);
  await waitUntil(() => el.moreToLoad);
  const cache = window.appGlobals.cache;
  const request = cache.getCurrentPostListRequestForGroup(1);
  let finish!: (post: YpPostData) => void;
  window.serverApi.getPost = () => new Promise(resolve => { finish = resolve; });
  const loading = el._refreshPost(new CustomEvent("refresh", { detail: { id: 1 } }));
  cache.cachedPostItem = current;
  const parent = el.parentElement!;
  el.remove();
  const ratings = [{ count: 2, averageRating: 4 }];
  finish({ ...current, counter_points: 0, public_data: { ratings } } as YpPostData);
  await loading;
  expect(current.public_data).to.eql({ tags: "keep", ratings });
  expect(current.counter_points).to.equal(3);
  expect(cache.cachedPostItem).to.equal(current);
  expect(cache.currentPostListForGroup[1][0]).to.equal(current);
  expect(cache.getPostFromCache(1)).to.equal(current);
  expect(cache.getCurrentPostListRequestForGroup(1)).to.equal(request);
  parent.append(el);
  await el.updateComplete;
  expect(el.posts?.[0].public_data?.ratings).to.eql(ratings);
});

for (const change of ["sort", "reload", "filter out"]) {
  it(`merges confirmed ratings after a list replacement (${change})`, async () => {
    const el = await list();
    const original = page([1, 2]);
    const current = original.posts[0];
    current.group_id = 1;
    requests[0].reply(original);
    await waitUntil(() => el.posts?.length === 2);
    const cache = window.appGlobals.cache;
    const selected = cache.cachedPostItem = { ...current, name: "Detail selection" };
    let finish!: (post: YpPostData) => void;
    window.serverApi.getPost = () => new Promise(resolve => { finish = resolve; });
    const loading = el._refreshPost(new CustomEvent("refresh", { detail: { id: 1 } }));
    if (change === "reload") void el.refreshGroupFromFilter();
    else if (change === "sort") el.filter = "top";
    else el.searchingFor = "playground";
    await el.updateComplete;
    const next = page(change === "filter out" ? [2] : [2, 1], 5);
    const row = next.posts[1];
    if (row) Object.assign(row, { name: "Newer row", group_id: 1, counter_points: 7, public_data: { tags: "new" } });
    requests[1].reply(next);
    await waitUntil(() => el.posts?.[0].id === 2);
    const request = cache.getCurrentPostListRequestForGroup(1);
    const ratings = [{ count: 3, averageRating: 4 }];
    finish({ ...current, counter_points: 1, public_data: { ratings } } as YpPostData);
    await loading;
    expect(cache.getPostFromCache(1)).to.equal(current);
    expect(current.public_data?.ratings).to.eql(ratings);
    expect(selected.public_data?.ratings).to.eql(ratings);
    expect(cache.getCurrentPostListRequestForGroup(1)).to.equal(request);
    expect(el.posts).to.eql(next.posts);
    expect(next.posts[0].public_data).to.equal(undefined);
    if (row) {
      expect(row.public_data).to.eql({ tags: "new", ratings });
      expect([row.name, row.counter_points]).to.eql(["Newer row", 7]);
    }
  });
}

it("ignores a late rating from a previous account while the group is cached", async () => {
  const el = await list();
  requests[0].reply(page([1]));
  await waitUntil(() => !!el.posts?.length);
  const previous = window.appUser;
  const current = el.posts![0];
  try {
    window.appUser = { user: { id: 1 } } as typeof window.appUser;
    let finish!: (post: YpPostData) => void;
    window.serverApi.getPost = () => new Promise(resolve => { finish = resolve; });
    const loading = el._refreshPost(new CustomEvent("refresh", { detail: { id: 1 } }));
    el.remove();
    window.appUser.user = { id: 2 } as YpUserData;
    finish({ ...current, public_data: { ratings: [{ count: 1, averageRating: 1 }] } } as YpPostData);
    await loading;
    expect(current.public_data?.ratings).to.equal(undefined);
    expect(window.appGlobals.cache.getPostFromCache(1)).to.equal(current);
  } finally {
    window.appUser = previous;
  }
});

it("merges delayed ratings without replacing newer content or confirmed point counts in the active list", async () => {
  const el = await list();
  const data = page([1], 3);
  const current = data.posts[0];
  current.group_id = 1;
  requests[0].reply(data);
  await waitUntil(() => el.moreToLoad);
  const cache = window.appGlobals.cache;
  const request = cache.getCurrentPostListRequestForGroup(1);
  let finish!: (post: YpPostData) => void;
  window.serverApi.getPost = () => new Promise(resolve => { finish = resolve; });
  const loading = el._refreshPost(new CustomEvent("refresh", { detail: { id: 1 } }));
  const ratings = [{ averageRating: 3.5, count: 2 }];
  const snapshot = { ...current, counter_points: 3, public_data: { ratings } } as YpPostData;
  Object.assign(current, { name: "Edited idea", counter_points: 4, public_data: { tags: "keep" } });
  const row = { ...current, name: "Navigation copy" };
  const detail = { ...current, name: "Detail copy" };
  cache.setCurrentPostListForGroup(1, [row], request);
  cache.postItemsCache[1] = detail;
  finish(snapshot);
  await loading;
  expect(el.posts?.[0]).to.equal(current);
  expect(cache.currentPostListForGroup[1][0]).to.equal(row);
  expect(cache.getPostFromCache(1)).to.equal(detail);
  expect(cache.getCurrentPostListRequestForGroup(1)).to.equal(request);
  expect([current.name, row.name, detail.name]).to.eql(["Edited idea", "Navigation copy", "Detail copy"]);
  for (const post of [current, row, detail]) {
    expect(post.counter_points).to.equal(4);
    expect(post.public_data).to.eql({ tags: "keep", ratings });
  }
});

it("applies only the latest rating refresh per idea to the list and both caches", async () => {
  const el = await list();
  requests[0].reply(page([1, 2], 4));
  await waitUntil(() => el.moreToLoad);
  const cache = window.appGlobals.cache;
  const listRequest = cache.getCurrentPostListRequestForGroup(1);
  const originals = [...el.posts!];
  const replies: ((post?: YpPostData) => void)[] = [];
  window.serverApi.getPost = () => new Promise(resolve => replies.push(resolve));
  const refresh = (id: number) => el._refreshPost(new CustomEvent("refresh", { detail: { id } }));
  const rated = (id: number, score: number) => ({
    id, name: "Idea " + id, group_id: 1,
    public_data: { ratings: [{ averageRating: score, count: 1 }] },
  }) as YpPostData;
  const old = refresh(1);
  const other = refresh(2);
  const recent = refresh(1);
  const first = rated(1, 4);
  const second = rated(2, 3);
  replies[2](first);
  replies[1](second);
  await Promise.all([recent, other]);
  replies[0](rated(1, 1));
  await old;
  for (const post of [first, second]) {
    const original = originals[post.id - 1];
    expect(el.posts?.[post.id - 1]).to.equal(original);
    expect(cache.getPostFromCache(post.id)).to.equal(original);
    expect(cache.currentPostListForGroup[1][post.id - 1]).to.equal(original);
    expect(original.public_data?.ratings).to.eql(post.public_data?.ratings);
  }
  expect(cache.getCurrentPostListRequestForGroup(1)).to.equal(listRequest);

  const superseded = refresh(1);
  const failed = refresh(1);
  replies[4]();
  await failed;
  replies[3](rated(1, 2));
  await superseded;
  expect(el.posts?.[0]).to.equal(originals[0]);
  expect(cache.getPostFromCache(1).public_data?.ratings).to.eql(first.public_data?.ratings);
});

it("keeps refreshed ratings through detail pagination and returning to the list", async () => {
  const el = await list();
  requests[0].reply(page([1, 2], 4));
  await waitUntil(() => el.moreToLoad);
  const cache = window.appGlobals.cache;
  const request = cache.getCurrentPostListRequestForGroup(1)!;
  const posts = cache.currentPostListForGroup[1];
  const rating = { id: 9, type_index: 0, post_id: 1, value: 4, count: 1, averageRating: 4 };
  const rated = { ...posts[0], group_id: 1, public_data: { ...posts[0].public_data!, ratings: [rating] } };
  window.serverApi.getPost = async () => rated;
  await el._refreshPost(new CustomEvent("refresh", { detail: { id: 1 } }));
  expect(el.posts?.[0]).to.equal(posts[0]);
  expect(cache.getPostFromCache(1)).to.equal(posts[0]);
  expect(posts[0].public_data?.ratings).to.eql([rating]);
  expect(cache.getCurrentPostListRequestForGroup(1)).to.equal(request);
  expect(request.nextOffset).to.equal(2);
  const parent = el.parentElement!;
  el.remove();
  // The detail view guards both references while fetching the next page.
  expect(cache.currentPostListForGroup[1]).to.equal(posts);
  cache.setCurrentPostListForGroup(1, [...posts, ...page([3, 4]).posts], { ...request, nextOffset: 4 });
  parent.append(el);
  await el.updateComplete;
  expect(el.posts).to.have.length(4);
  expect(el.posts?.[0].public_data?.ratings?.[0].averageRating).to.equal(4);
  expect(el.moreToLoad).to.equal(false);
});

it("preserves the page offset on failure, retries once and handles duplicate boundary rows", async () => {
  const el = await list();
  requests[0].reply(page([1, 2], 5));
  await waitUntil(() => el.moreToLoad);
  const failed = el._loadMoreData();
  void el._loadMoreData();
  expect(requests).to.have.length(2);
  requests[1].reply(null);
  await failed;
  await el.updateComplete;
  expect(el.posts).to.have.length(2);
  el.shadowRoot!.querySelector<HTMLElement>('[role="alert"] md-text-button')!.click();
  expect(requests[2].url).to.equal(requests[1].url);
  expect(requests[2].url).to.include("offset=2");
  requests[2].reply(page([2, 3], 5));
  await waitUntil(() => el.moreToLoad);
  const last = el._loadMoreData();
  expect(requests[3].url).to.include("offset=4");
  requests[3].reply(page([4], 5));
  await last;
  expect(el.posts?.map(post => post.id)).to.eql([1, 2, 3, 4]);
  expect(el.moreToLoad).to.be.false;
});

it("cancels on detach and resumes an interrupted first page on reconnect", async () => {
  const el = await list();
  const parent = el.parentElement!;
  el.remove();
  expect(requests[0].signal?.aborted).to.be.true;
  requests[0].reply(page([5]));
  await el.updateComplete;
  expect(el.posts).to.be.undefined;
  parent.append(el);
  await waitUntil(() => requests.length === 2);
  requests[1].reply(page([2]));
  await waitUntil(() => el.posts?.[0]?.id === 2);
});

it("resumes an interrupted first page when reconnecting schedules a viewport update", async () => {
  const el = await list();
  const parent = el.parentElement!;
  el.remove();
  const wide = matchMedia("(min-width: 900px)").matches;
  // Simulate a breakpoint change while the cached page had no resize listener.
  el.wide = !wide;
  await el.updateComplete;
  parent.append(el);
  expect(el.isUpdatePending).to.be.true;
  await el.updateComplete;
  expect(el.wide).to.equal(wide);
  expect(requests).to.have.length(2);
  expect(requests[1].url).to.equal(requests[0].url);
  requests[1].reply(page([2]));
  await waitUntil(() => el.posts?.[0]?.id === 2);
  requests[0].reply(page([5]));
  await el.updateComplete;
  expect(el.posts?.map(post => post.id)).to.eql([2]);
});

it("scopes category counts to the active group and selects by ID without mutating source categories", async () => {
  const data = group(8, [4, 5]);
  const el = await list(group(1, [9]));
  await waitUntil(() => requests.some(r => r.url === "counts/1/open"));
  el.group = data;
  await waitUntil(() => requests.some(r => r.url === "counts/8/open"));
  const stale = requests.find(r => r.url === "counts/1/open")!;
  expect(stale.signal?.aborted).to.be.true;
  requests.find(r => r.url === "counts/8/open")!.reply(counts(5));
  stale.reply(counts(9));
  const filter = el.shadowRoot!.querySelector<YpPostsFilter>("#postsFilter")!;
  await waitUntil(() => !!filter.shadowRoot?.querySelector("#categoriesMenu"));
  const menu = filter.shadowRoot!.querySelector<MdOutlinedSelect>("#categoriesMenu")!;
  await menu.updateComplete;
  expect(menu.querySelectorAll("md-select-option")).to.have.length(2);
  expect(menu.displayText).to.equal("categories.the_all (5)");
  expect(menu.querySelector("yp-image")).to.equal(null);
  expect(data.Categories![1].count).to.be.undefined;
  menu.value = "5";
  menu.dispatchEvent(new Event("change"));
  await el.updateComplete;
  expect(el.categoryId).to.equal(5);
  expect(menu.displayText).to.equal("Area / 5 (5)");
  expect(requests.at(-1)!.url).to.include("/posts/newest/5/open?offset=0");
  expect(filter.buildPostsUrlPath()).to.equal("/group/8/open/posts/newest/5/Area%20%2F%205");
});

it("shows only current locations, includes zero coordinates, and retries a failed request", async () => {
  const loads: { id: number; signal?: AbortSignal; reply: (value: unknown) => void }[] = [];
  window.serverApi.getPostLocations = (_type, id, signal) =>
    new Promise(resolve => loads.push({ id, signal, reply: resolve }));
  const map = await fixture<YpPostMap>(html`<yp-post-map collectionType="group" .collectionId=${1}></yp-post-map>`);
  map.collectionId = 2;
  await map.updateComplete;
  expect(loads[0].signal?.aborted).to.equal(true);
  expect(loads[1].id).to.equal(2);
  loads[1].reply(null);
  const retry = () => map.shadowRoot!.querySelector<HTMLElement>(".retry");
  await waitUntil(() => !!retry());
  retry()!.click();
  const location = { latitude: 0, longitude: -1 };
  loads[2].reply([{ id: 2, name: "Current", location, Group: group(2) }]);
  loads[0].reply([{ id: 1, name: "Previous", location, Group: group(1) }]);
  await waitUntil(() => !!map.shadowRoot?.querySelector(".places"));
  expect(map.shadowRoot!.querySelector("a")?.pathname).to.equal("/post/2");
  expect(map.shadowRoot!.textContent).not.to.include("Previous");
  expect(map.shadowRoot!.querySelector("lit-google-map")).to.equal(null);
  document.dispatchEvent(new CustomEvent("yp-refresh-group-posts"));
  expect(loads.length).to.equal(4);
  map.remove();
  expect(loads[3].signal?.aborted).to.equal(true);
});
