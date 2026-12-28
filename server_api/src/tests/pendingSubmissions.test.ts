import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express, { type RequestHandler } from "express";
import passport from "passport";
import { pendingSubmissions } from "../pendingSubmissions.js";

test("pending writes require the current session to match the reviewed owner", async (t) => {
  let account: number | undefined = 7;
  const writes: string[] = [];
  const controller: RequestHandler = (req, res) => {
    writes.push(`${req.method} ${req.baseUrl}${req.path}`);
    res.json({ user: req.user, body: req.body, path: req.path });
  };
  const app = express();
  app.use(express.json(), express.urlencoded({ extended: false }), passport.initialize());
  app.use((req, _res, next) => {
    if (account) req.user = { id: account };
    next();
  });
  app.use("/api/pending", pendingSubmissions(controller, controller));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/api/pending`;
  const send = (method: string, path: string, owner?: string) => {
    const form = path === "/posts/3";
    return fetch(url + path, {
      method,
      headers: {
        ...(owner && { "X-YP-Pending-Owner": owner }),
        "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json",
      },
      body: form ? "name=Idea" : JSON.stringify({ value: 1 }),
    });
  };

  for (const [method, path] of [
    ["POST", "/posts/3"], ["POST", "/points/3"],
    ["POST", "/posts/8/endorse"], ["DELETE", "/posts/8/endorse"],
  ]) {
    const previous = writes.length;
    for (const [session, owner] of [[9, "7"], [undefined, "7"], [7, undefined], [7, "07"]] as const) {
      account = session;
      const rejected = await send(method, path, owner);
      assert.equal(rejected.status, 412);
      assert.deepEqual(await rejected.json(), { code: "PENDING_OWNER_MISMATCH" });
      assert.equal(writes.length, previous);
    }
    account = 7;
    const response = await send(method, path, "7");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      user: { id: 7 }, body: path === "/posts/3" ? { name: "Idea" } : { value: 1 },
      path: path.replace(/^\/(points|posts)/, ""),
    });
    assert.deepEqual(writes.slice(previous), [`${method} /api/pending${path}`]);
  }

  for (const [method, path] of [
    ["DELETE", "/posts/3"], ["POST", "/points/url_preview"],
    ["PUT", "/posts/3"], ["POST", "/points/3/endorse"],
  ]) {
    assert.equal((await send(method, path, "7")).status, 404);
  }
  assert.equal(writes.length, 4);
});
