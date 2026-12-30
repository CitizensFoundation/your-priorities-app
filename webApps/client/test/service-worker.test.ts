import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const origin = "https://client.example";
const script = "/bundle-001.js";
const assets = [script, "/fonts/abc.woff2", "/fonts/abc.css", "/emoji/abc.json"];
const source = readFileSync(new URL("../sw.js", import.meta.url), "utf8")
  .replace("/*__PUBLIC_ASSETS__*/[]", JSON.stringify(assets))
  .replace("__PUBLIC_LOCALES__", "locales-v1")
  .replace("__ASSET_VERSION__", "abc");

function worker() {
  const events: Record<string, (event: object) => void> = {};
  const stored = new Map<string, Response>();
  const deleted: string[] = [];
  const state = {
    requests: 0, claims: 0, unavailable: false, offline: false, quota: false,
    response: new Response("public", { headers: { "Content-Type": "text/javascript; charset=utf-8" } }),
  };
  const caches = {
    async keys() {
      if (state.unavailable) throw new Error("No storage");
      return ["yrpri9-cachev1", "yrpri-client-assets-abc", "yrpri-client-assets-old", "other-worker"];
    },
    async delete(key: string) { deleted.push(key); },
    async open(key: string) {
      if (state.unavailable) throw new Error("No storage");
      assert.equal(key, "yrpri-client-assets-abc");
      return {
        async match(request: Request) { return stored.get(request.url)?.clone(); },
        async put(request: Request, response: Response) {
          if (state.quota) throw new Error("Storage full");
          stored.set(request.url, response);
        },
      };
    },
  };
  runInNewContext(source, {
    caches, URL, Response, Request,
    async fetch() {
      state.requests++;
      if (state.offline) throw new Error("Offline");
      return state.response.clone();
    },
    self: {
      location: { origin },
      skipWaiting: async () => {},
      clients: { async claim() { state.claims++; } },
      addEventListener(name: string, fn: (event: object) => void) { events[name] = fn; },
    },
  });
  function request(path: string, init: RequestInit = {}, navigate = false) {
    const request = new Request(new URL(path, origin), init);
    if (navigate) Object.defineProperty(request, "mode", { value: "navigate" });
    let response: Promise<Response> | undefined;
    events.fetch({ request, respondWith(promise: Promise<Response>) { response = promise; } });
    return response;
  }
  function run(event: "install" | "activate") {
    return new Promise<void>((resolve, reject) => {
      events[event]({ waitUntil(promise: Promise<void>) { promise.then(resolve, reject); } });
    });
  }
  return { state, request, stored, deleted, run };
}

test("only obsolete Your Priorities caches are cleared on activation", async () => {
  const { run, state, deleted } = worker();
  await run("install");
  await run("activate");
  assert.deepEqual(deleted.sort(), ["yrpri-client-assets-old", "yrpri9-cachev1"]);
  assert.equal(state.claims, 1);
  assert.equal(state.requests, 0);
});

test("the worker bypasses account data, submissions, external URLs and arbitrary paths", () => {
  const { request, state } = worker();
  for (const path of ["/api", "/API/users", "/api/groups/1", "/index.html", "/group/1",
    "/config.json", "/bundle-002.js", script + "?token=abc", "https://other.example" + script,
    "/locales-v2/en/translation.json", "/locales-v1/x/y/translation.json", "/images/photo.jpg"]) {
    assert.equal(request(path), undefined, path);
  }
  assert.equal(request("/api/export", {}, true), undefined);
  for (const method of ["POST", "DELETE", "PUT", "HEAD", "PATCH"]) {
    assert.equal(request(script, { method }), undefined);
  }
  assert.equal(request(script, { headers: { authorization: "test" } }), undefined);
  assert.equal(request(script, { headers: { range: "bytes=0-100" } }), undefined);
  assert.equal(request(script, { cache: "no-store" }), undefined);
  assert.equal(state.requests, 0);
});

test("versioned static assets and translations work from cache and respect explicit reloads", async () => {
  for (const [path, type] of [[script, "application/javascript"], [assets[1], "font/woff2"],
    [assets[2], "text/css"], [assets[3], "application/json"], ["/locales-v1/pt_br/translation.json", "application/json"]]) {
    const { request, state } = worker();
    state.response = new Response("one", { headers: { "Content-Type": type } });
    assert.equal(await (await request(path))!.text(), "one");
    state.offline = true;
    assert.equal(await (await request(path))!.text(), "one");
    state.offline = false;
    state.response = new Response("two", { headers: { "Content-Type": type } });
    assert.equal(await (await request(path, { cache: "reload" }))!.text(), "two");
    assert.equal(await (await request(path))!.text(), "two");
    assert.equal(state.requests, 2);
  }
});

test("never persists HTML, private or uncacheable content, partial responses, errors or redirects", async () => {
  const { request, state, stored } = worker();
  for (const [key, value] of [["Content-Type", "text/html"], ["Cache-Control", "max-age=120, private"],
    ["Cache-Control", "no-store"], ["Cache-Control", "no-cache"], ["Vary", "Accept-Encoding, Cookie"],
    ["Vary", "Authorization"], ["Vary", "*"]]) {
    state.response = new Response("ignore", { headers: { "Content-Type": "text/javascript", [key]: value } });
    await request(script);
    assert.equal(stored.size, 0, key + "=" + value);
  }
  for (const status of [206, 302, 403, 404, 503]) {
    state.response = new Response("error", { status, headers: { "Content-Type": "text/javascript" } });
    assert.equal((await request(script))?.status, status);
    assert.equal(stored.size, 0);
  }
  const redirect = new Response("redirect", { headers: { "Content-Type": "text/javascript" } });
  Object.defineProperty(redirect, "redirected", { value: true });
  state.response.clone = () => redirect;
  await request(script);
  assert.equal(stored.size, 0);
});

test("storage denial or quota failure does not block requests or return HTML for scripts", async () => {
  const { state, request, run, stored } = worker();
  state.quota = true;
  assert.equal(await (await request(script))!.text(), "public");
  assert.equal(stored.size, 0);
  state.unavailable = true;
  await run("install");
  await run("activate");
  assert.equal(state.claims, 1);
  assert.equal(await (await request(script))!.text(), "public");
  assert.equal(await (await request("/group/1", {}, true))!.text(), "public");
  state.offline = true;
  await assert.rejects(request(script)!, /Offline/);
  const fallback = await request("/group/1", {}, true);
  assert.equal(fallback?.status, 503);
  assert.equal(fallback?.headers.get("cache-control"), "no-store");
  assert.match(fallback!.headers.get("content-type")!, /^text\/html/);
  assert.equal(await fallback?.text(), "Offline");
});
