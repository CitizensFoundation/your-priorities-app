import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express, { type RequestHandler, type Response } from "express";
import passport from "passport";
import type { Model, Transaction } from "sequelize";
import { savePostContribution, updateVoteCounter } from "../utils/savePostContribution.cjs";
import { createVisiblePostGroupLookup } from "../utils/visiblePostGroup.cjs";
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

test("each vote counter finishes before a switch or a confirmation can proceed", async () => {
  const totals = { counter_endorsements_up: 24, counter_endorsements_down: 3 };
  const change = async (key: keyof typeof totals, delta: number) => {
    await new Promise<void>(resolve => setImmediate(resolve));
    totals[key] += delta;
  };
  const db = { Post: { async findOne() {
    return {
      group_id: 3,
      increment: (key: keyof typeof totals) => change(key, 1),
      decrement: (key: keyof typeof totals) => change(key, -1),
    };
  } } } as unknown as Parameters<typeof updateVoteCounter>[0];

  assert.equal(await updateVoteCounter(db, 41, "counter_endorsements_down", -1), 3);
  assert.equal(totals.counter_endorsements_down, 2);
  assert.equal(await updateVoteCounter(db, 41, "counter_endorsements_up", 1), 3);
  assert.equal(totals.counter_endorsements_up, 25);
});

test("pending writes require the reviewed owner and group through persistence", async (t) => {
  let account: number | undefined = 7;
  const writes: string[] = [];
  const transaction = { LOCK: { UPDATE: "UPDATE" } } as Transaction;
  let group = 3;
  let visible = true;
  let revokeOnMove = false;
  let authorId = 6;
  let publicGroup = false;
  let controllers = 0;
  let moveBeforeSave = false;
  let locked = false;
  const db = {
    Group: { ACCESS_PUBLIC: 0 }, Community: {},
    Post: { findOne({ where, ...options }: {
      where: { id: number; group_id: number }; transaction?: Transaction; lock?: string;
    }) {
      if (options.transaction) {
        assert.equal(options.transaction, transaction);
        assert.equal(options.lock, transaction.LOCK.UPDATE);
        locked = where.id === 8 && where.group_id === group;
      }
      if (options.transaction) return Promise.resolve(locked ? { id: 8 } : null);
      assert.equal(where.group_id, undefined, "visibility must be checked without assuming a destination");
      return Promise.resolve(where.id === 8 && group ? {
        id: 8, user_id: authorId, Group: { id: group, access: publicGroup ? 0 : 2 },
      } : null);
    } },
    sequelize: { async transaction(run: (tx: Transaction) => Promise<unknown>) {
      try {
        return await run(transaction);
      } finally {
        locked = false;
      }
    } },
  } as unknown as Parameters<typeof savePostContribution>[0] & Parameters<typeof createVisiblePostGroupLookup>[0];
  const visibleGroup = createVisiblePostGroupLookup(db, (candidate, req, done) => {
    assert.equal(candidate.id, group);
    assert.deepEqual(req.user, { id: account });
    done(null, visible);
  });
  const controller: RequestHandler = async (req, res) => {
    controllers++;
    if (moveBeforeSave) {
      group = 4;
      if (revokeOnMove) visible = false;
    }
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
  app.use("/api/pending", pendingSubmissions(controller, controller, visibleGroup, controller));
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
      visible = false;
      const before = controllers;
      for (const destination of [3, 4, 0]) {
        group = destination;
        const unavailable = await send(method, path, "7");
        assert.equal(unavailable.status, 404);
        assert.equal(await unavailable.text(), "Not Found");
        assert.equal(writes.length, previous);
      }
      assert.equal(controllers, before, "a private or absent post never reaches the write controller");
      group = 4;
      for (const access of ["author", "public"]) {
        authorId = access === "author" ? 7 : 6;
        publicGroup = access === "public";
        assert.equal((await send(method, path, "7")).status, 409);
      }
      publicGroup = false;
      visible = true;
      group = 3;
      moveBeforeSave = revokeOnMove = true;
      const hidden = await send(method, path, "7");
      assert.equal(hidden.status, 404);
      assert.equal(await hidden.text(), "Not Found");
      assert.equal(writes.length, previous);
      revokeOnMove = false;
      visible = true;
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

  const survey = "/groups/3/survey";
  const answers = { structuredAnswers: [{ uniqueId: "where", value: "Crossing" }] };
  const submit = (owner?: string) => fetch(url + survey, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(owner && { "X-YP-Pending-Owner": owner }) },
    body: JSON.stringify(answers),
  });
  for (const [session, owner] of [
    [9, "7"], [7, "anonymous"], [undefined, "7"], [undefined, undefined], [7, undefined], [7, "07"],
  ] as const) {
    account = session;
    const rejected = await submit(owner);
    assert.equal(rejected.status, 412);
    assert.deepEqual(await rejected.json(), { code: "PENDING_OWNER_MISMATCH" });
    assert.equal(writes.length, 4);
  }
  for (const id of [7, undefined]) {
    account = id;
    const accepted = await submit(id ? String(id) : "anonymous");
    assert.equal(accepted.status, 200);
    assert.deepEqual(await accepted.json(), {
      ...(id && { user: { id } }), body: answers, path: "/3/survey",
    });
  }
  assert.equal((await send("POST", "/posts/3", "anonymous")).status, 412);
  assert.equal((await send("POST", "/groups/3", "anonymous")).status, 404);
  assert.equal((await send("DELETE", survey, "anonymous")).status, 404);
  assert.equal(writes.length, 6);
});
