import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express, { type RequestHandler, type Response } from "express";
import passport from "passport";
import type { Model, Transaction } from "sequelize";
import { savePostContribution } from "../utils/savePostContribution.cjs";
import { pendingSubmissions } from "../pendingSubmissions.js";

test("ordinary contributions keep their existing save path", async () => {
  const record = {
    save(...args: unknown[]) {
      assert.deepEqual(args, []);
      return Promise.resolve(this);
    },
  } as unknown as Model;
  const response = { locals: {} } as Response;
  const db = {} as Parameters<typeof savePostContribution>[0];
  assert.equal(await savePostContribution(db, response, record), record);
});

test("pending writes require the reviewed owner and group through persistence", async (t) => {
  let account: number | undefined = 7;
  const writes: string[] = [];
  const transaction = { LOCK: { UPDATE: "UPDATE" } } as Transaction;
  let group = 3;
  let moveBeforeSave = false;
  let locked = false;
  const db = {
    Post: { findOne({ where, ...options }: {
      where: { id: number; group_id: number }; transaction?: Transaction; lock?: string;
    }) {
      if (options.transaction) {
        assert.equal(options.transaction, transaction);
        assert.equal(options.lock, transaction.LOCK.UPDATE);
        locked = where.id === 8 && where.group_id === group;
      }
      return Promise.resolve(where.id === 8 && where.group_id === group ? { id: 8 } : null);
    } },
    sequelize: { async transaction(run: (tx: Transaction) => Promise<unknown>) {
      try {
        return await run(transaction);
      } finally {
        locked = false;
      }
    } },
  } as unknown as Parameters<typeof savePostContribution>[0];
  const controller: RequestHandler = async (req, res) => {
    if (moveBeforeSave) group = 4;
    if (req.path.endsWith("/endorse") || req.baseUrl.endsWith("/points")) {
      const record = { save(options: { transaction?: Transaction }) {
        assert.ok(locked, "save must run under the matching post lock");
        assert.equal(options.transaction, transaction);
        return Promise.resolve(this);
      } } as unknown as Model;
      if (!await savePostContribution(db, res, record)) return;
    }
    writes.push(`${req.method} ${req.baseUrl}${req.path}`);
    res.json({ user: req.user, body: req.body, path: req.path });
  };
  const app = express();
  app.use(express.json(), express.urlencoded({ extended: false }), passport.initialize());
  app.use((req, _res, next) => {
    if (account) req.user = { id: account };
    next();
  });
  app.use("/api/pending", pendingSubmissions(controller, controller, db.Post));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/api/pending`;
  const payload = (path: string) => path === "/posts/3" ? { name: "Idea" } :
    path.startsWith("/points/") ? { postId: 8, value: 1 } : { post_id: 8, value: 1 };
  const send = (method: string, path: string, owner?: string, expected = "3", data = payload(path)) => {
    const form = path === "/posts/3";
    return fetch(url + path, {
      method,
      headers: {
        ...(owner && { "X-YP-Pending-Owner": owner }),
        ...(expected && { "X-YP-Pending-Group": expected }),
        "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json",
      },
      body: form ? "name=Idea" : JSON.stringify(data),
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
    if (path !== "/posts/3") {
      for (const invalid of ["", "0", "3.5", "03", "NaN"]) {
        assert.equal((await send(method, path, "7", invalid)).status, 400);
      }
      const wrongTarget = path.startsWith("/points/") ? { postId: -8, value: 1 } : { post_id: 9, value: 1 };
      assert.equal((await send(method, path, "7", "3", wrongTarget)).status, 400);
      for (const lateMove of [false, true]) {
        group = lateMove ? 3 : 4;
        moveBeforeSave = lateMove;
        const conflict = await send(method, path, "7");
        assert.equal(conflict.status, 409);
        assert.deepEqual(await conflict.json(), { code: "PENDING_GROUP_CHANGED" });
        assert.equal(writes.length, previous);
        group = 3;
        moveBeforeSave = false;
      }
    }
    const response = await send(method, path, "7", path === "/posts/3" ? "" : "3");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      user: { id: 7 }, body: payload(path),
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
  // A point cannot use a different group's URL even if the header matches the post.
  assert.equal((await send("POST", "/points/4", "7")).status, 409);
  assert.equal(writes.length, 4);
});
