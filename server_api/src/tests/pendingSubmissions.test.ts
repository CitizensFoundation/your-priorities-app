import "./offline.js";
import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express, { type RequestHandler, type Response } from "express";
import passport from "passport";
import { type Model, Transaction } from "sequelize";
import { removePostEndorsement, saveIdeaWithAuthorVote, savePostContribution, savePostEndorsement } from "../utils/savePostContribution.js";
import { createVisiblePostGroupLookup } from "../utils/visiblePostGroup.js";
import { pendingSubmissions } from "../pendingSubmissions.js";

const req = { user: { id: 7 }, isAuthenticated: () => true, headers: {} };
const openGroup = {
  access: 0, user_id: 9,
  async getCommunity(options: { transaction: Transaction; lock: string }) {
    assert.ok(options.transaction);
    assert.ok(options.lock === Transaction.LOCK.SHARE || options.lock === Transaction.LOCK.NO_KEY_UPDATE);
    return { access: 0, configuration: {} };
  },
};

test("ordinary contributions keep the post lock through the reply and counter writes", async () => {
  const tx = { LOCK: Transaction.LOCK } as Transaction;
  const post = { id: 41, group_id: 3 };
  const response = { req, locals: {} } as unknown as Response;
  const db = {
    sequelize: { transaction: (run: (transaction: Transaction) => Promise<unknown>) => run(tx) },
    Group: { async findOne() { return openGroup; } },
    Post: { async findOne(options: { where: unknown; lock: string; transaction: Transaction }) {
      assert.deepEqual(options.where, post);
      assert.equal(options.lock, tx.LOCK.UPDATE);
      assert.equal(options.transaction, tx);
      return post;
    } },
  } as unknown as Parameters<typeof savePostContribution>[0];
  const saved = await savePostContribution(db, response, { ...post, user_id: 7 }, { value: 1 },
    async ({ transaction, post: locked }) => {
      assert.equal(transaction, tx);
      assert.equal(locked, post);
      return { id: 42 };
    });
  assert.deepEqual(saved, { id: 42 });
});

test("an ordinary endorsement commits the counter before a guarded change can read the selection", async () => {
  const tx = { LOCK: Transaction.LOCK } as Transaction;
  const author = { user_id: 7, post_id: 41, data: {}, ip_address: "127.0.0.1", user_agent: "legacy" };
  const ordinary = { req, locals: {} } as unknown as Response;
  const reviewed = { req, locals: { reviewedPost: { id: 41, group_id: 3 } } } as unknown as Response;
  const events: string[] = [];
  const totals = { counter_endorsements_up: 0, counter_endorsements_down: 0 };
  const vote = {
    value: 0, set() {},
    async save({ transaction }: { transaction: Transaction }) {
      assert.equal(transaction, tx);
      events.push("save");
    },
  };
  const db = {
    sequelize: {
      async query() {},
      async transaction(run: (tx: Transaction) => Promise<unknown>) {
        const result = await run(tx);
        events.push("commit");
        return result;
      },
    },
    Group: { async findOne() { return { ...openGroup, configuration: { canVote: true } }; } },
    Endorsement: { async findOne() { return vote; } },
    Post: { async findOne() { return { async increment(delta: typeof totals, { transaction }: { transaction: Transaction }) {
      assert.equal(transaction, tx);
      await new Promise<void>(resolve => setImmediate(resolve));
      totals.counter_endorsements_up += delta.counter_endorsements_up;
      totals.counter_endorsements_down += delta.counter_endorsements_down;
      events.push("count");
    } }; } },
  } as unknown as Parameters<typeof savePostEndorsement>[0];
  for (const value of [1, -1, 1]) {
    await savePostEndorsement(db, ordinary, { ...author, value }, 3);
    assert.deepEqual(events.splice(0), ["save", "count", "commit"]);
    assert.deepEqual(totals, { counter_endorsements_up: Number(value > 0), counter_endorsements_down: Number(value < 0) });
  }
  await removePostEndorsement(db, reviewed, 41, 7, 1, 3);
  assert.deepEqual(totals, { counter_endorsements_up: 0, counter_endorsements_down: 0 });
});

test("guarded votes read the latest selection under the post lock, including concurrent first votes", async () => {
  const res = { req, locals: { reviewedPost: { id: 41, group_id: 3 } } } as unknown as Response;
  const tx = { LOCK: Transaction.LOCK } as Transaction;
  const events: string[] = [];
  let current: number | undefined;
  const totals = [0, 0];
  let last = Promise.resolve();
  type Lookup = { where: unknown; transaction: Transaction; lock: string };
  const record = (value: number) => ({
    value,
    set() {},
    async save({ transaction }: { transaction: Transaction }) {
      assert.equal(transaction, tx);
      events.push("save");
      current = this.value;
    },
  });
  const db = {
    Group: { async findOne() { return { ...openGroup, configuration: { canVote: true } }; } },
    sequelize: { async query() {}, transaction(run: (transaction: Transaction) => Promise<unknown>) {
      const next = last.then(() => run(tx));
      last = next.then(() => { events.push("commit"); });
      return next;
    } },
    Post: { async findOne(options: Lookup) {
      assert.deepEqual(options.where, { id: 41, group_id: 3 });
      assert.equal(options.transaction, tx);
      assert.equal(options.lock, tx.LOCK.UPDATE);
      events.push("post");
      return { id: 41, async increment(delta: unknown, { transaction }: { transaction: Transaction }) {
        assert.equal(transaction, tx);
        events.push("count");
        const before = totals.slice();
        assert.deepEqual(delta, {
          counter_endorsements_up: Number(current === 1) - before[0],
          counter_endorsements_down: Number(current === -1) - before[1],
        });
        totals[0] = Number(current === 1);
        totals[1] = Number(current === -1);
      } };
    } },
    Endorsement: {
      async findOne(options: Lookup) {
        assert.deepEqual(options.where, { post_id: 41, user_id: 7 });
        assert.equal(options.transaction, tx);
        assert.equal(options.lock, tx.LOCK.UPDATE);
        events.push("vote");
        return current === undefined ? null : record(current);
      },
      build({ value }: { value: number }) {
        assert.equal(current, undefined);
        return record(value);
      },
    },
  } as unknown as Parameters<typeof savePostEndorsement>[0];
  const submit = (value: number) => savePostEndorsement(db, res, {
    post_id: 41, user_id: 7, value, data: {}, user_agent: "browser", ip_address: "127.0.0.1",
  }, 3);
  for (const value of [1, -1, 1]) {
    const previous = current;
    const results = await Promise.all([submit(value), submit(value)]);
    assert.deepEqual(results.map(r => r?.oldEndorsementValue), [previous, value]);
    assert.equal(current, value);
    assert.deepEqual(events.splice(0), ["post", "vote", "save", "count", "commit", "post", "vote", "commit"]);
  }
});

test("votes on different posts and automatic author votes compete for one group allowance", async () => {
  const author = { user_id: 7, user_agent: "browser", ip_address: "127.0.0.1", data: {} };
  const votes: number[] = [];
  const posts: number[] = [];
  const rejected: number[] = [];
  type Tx = { release?: () => void; locked?: boolean; voting?: boolean };
  type Options = { transaction: Tx };
  let tail = Promise.resolve();
  const db = {
    sequelize: {
      async transaction(run: (tx: Tx) => Promise<unknown>) {
        const tx = { LOCK: Transaction.LOCK } as Tx;
        try { return await run(tx); } finally { tx.release?.(); }
      },
      async query(sql: string, { bind, transaction }: Options & { bind: number[] }) {
        assert.match(sql, /pg_advisory_xact_lock/);
        assert.deepEqual(bind, [7, 3]);
        const previous = tail;
        tail = new Promise<void>(release => { transaction.release = release; });
        await previous;
        transaction.locked = true;
      },
    },
    Group: { async findOne({ where, transaction, lock }: Options & { where: unknown; lock: string }) {
      assert.deepEqual(where, { id: 3 });
      assert.equal(transaction.locked, true);
      assert.equal(lock, transaction.voting ? Transaction.LOCK.SHARE : Transaction.LOCK.NO_KEY_UPDATE);
      return { ...openGroup, configuration: { canVote: true, maxNumberOfGroupVotes: "1" } };
    } },
    Post: {
      unscoped() { return this; },
      async findOne({ transaction }: Options) {
        transaction.voting = true;
        return { async increment() {} };
      },
    },
    Endorsement: {
      async findOne() { return null; },
      async count({ transaction }: Options) {
        assert.equal(transaction.locked, true);
        return votes.length;
      },
      build({ post_id, value }: { post_id: number; value: number }) {
        return { value, async save({ transaction }: Options) {
          assert.equal(transaction.locked, true);
          votes.push(post_id);
          return this;
        } };
      },
    },
  } as unknown as Parameters<typeof savePostEndorsement>[0];
  const submit = (id: number, kind: "idea" | "vote") => {
    const res = {
      req,
      locals: { reviewedPost: kind === "vote" ? { id, group_id: 3 } : undefined },
      status(code: number) { assert.equal(code, 409); return this; },
      json(error: unknown) {
        assert.deepEqual(error, { code: "GROUP_VOTE_LIMIT", isError: true });
        rejected.push(id);
      },
    } as unknown as Response;
    if (kind === "vote") return savePostEndorsement(db, res, { ...author, post_id: id, value: 1 }, 3);
    const post = { id, group_id: 3, async save({ transaction }: Options) {
      assert.equal(transaction.locked, true);
      posts.push(id);
    } } as unknown as Parameters<typeof saveIdeaWithAuthorVote>[2];
    return saveIdeaWithAuthorVote(db, res, post, author, async () => {});
  };
  for (const [first, second] of [["vote", "vote"], ["idea", "vote"], ["idea", "idea"]] as const) {
    const results = await Promise.all([submit(41, first), submit(42, second)]);
    assert.equal(results.filter(Boolean).length, 1);
    assert.deepEqual(votes.splice(0), [41]);
    assert.deepEqual(rejected.splice(0), [42]);
    assert.deepEqual(posts.splice(0), first === "idea" ? [41] : []);
  }
});

test("idea participation and publication use the locked group, including null legacy configuration", async () => {
  const tx = { LOCK: Transaction.LOCK } as Transaction;
  const author = { user_id: 7, user_agent: "browser", ip_address: "127.0.0.1", data: {} };
  const events: unknown[] = [];
  let group: { configuration: unknown } | null;
  const db = {
    sequelize: {
      transaction: (run: (transaction: Transaction) => Promise<unknown>) => run(tx),
      async query() { events.push("reserved"); },
    },
    Group: { async findOne({ lock, transaction }: { lock: string; transaction: Transaction }) {
      assert.equal(transaction, tx);
      assert.equal(lock, tx.LOCK.NO_KEY_UPDATE);
      events.push("settings");
      return group && { ...openGroup, ...group };
    } },
    Endorsement: { build() { return { async save({ transaction }: { transaction: Transaction }) {
      assert.equal(transaction, tx);
      events.push("author vote");
      return this;
    } }; } },
  } as unknown as Parameters<typeof saveIdeaWithAuthorVote>[0];
  const res = {
    req,
    status(code: number) { events.push(code); return this; },
    sendStatus(code: number) { events.push(code); },
    json(body: unknown) { events.push(body); },
  } as unknown as Response;
  const create = () => {
    const post = { id: 41, group_id: 3, status: "stale", async save({ transaction }: { transaction: Transaction }) {
      assert.equal(transaction, tx);
      events.push(this.status);
    } };
    return saveIdeaWithAuthorVote(db, res, post as unknown as Parameters<typeof saveIdeaWithAuthorVote>[2], author, async (transaction) => {
      assert.equal(transaction, tx);
      events.push("revision and counters");
    });
  };
  for (const configuration of [null, {}, { canAddNewPosts: true }, { allPostsBlockedByDefault: true }]) {
    group = { configuration };
    assert.ok(await create());
    assert.deepEqual(events.splice(0), ["reserved", "settings",
      configuration?.allPostsBlockedByDefault ? "blocked" : "published", "author vote", "revision and counters"]);
  }
  for (const canAddNewPosts of [false, "false"]) {
    group = { configuration: { canAddNewPosts } };
    assert.equal(await create(), null);
    assert.deepEqual(events.splice(0), ["reserved", "settings", 409, { code: "GROUP_POSTS_CLOSED", isError: true }]);
  }
  group = null;
  assert.equal(await create(), null);
  assert.deepEqual(events, ["reserved", "settings", 404]);
});

test("vote policy is checked under a shared group lock even when switching or releasing a positive vote", async () => {
  const tx = { LOCK: Transaction.LOCK } as Transaction;
  const events: unknown[] = [];
  let settings: unknown;
  const vote = { value: 0, set() {}, async save() { events.push("saved"); } };
  const db = {
    sequelize: {
      async transaction(run: (tx: Transaction) => Promise<unknown>) {
        const result = await run(tx);
        events.push("commit");
        return result;
      },
      async query() { events.push("reserve"); },
    },
    Post: { async findOne() { return { async increment() { events.push("count"); } }; } },
    Endorsement: { async findOne() { return vote; } },
    Group: { async findOne({ transaction, lock, where }: { transaction: Transaction; lock: string; where: unknown }) {
      assert.equal(transaction, tx);
      assert.equal(lock, tx.LOCK.SHARE);
      assert.deepEqual(where, { id: 3 });
      events.push("settings");
      return { ...openGroup, configuration: settings };
    } },
  } as unknown as Parameters<typeof savePostEndorsement>[0];
  const res = {
    req,
    locals: { reviewedPost: { id: 41, group_id: 3 } },
    status(code: number) { events.push(code); return this; },
    json(body: { code: string }) { events.push(body.code); },
  } as unknown as Response;
  const submit = (value: number) => value === 0
    ? removePostEndorsement(db, res, 41, 7, vote.value, 3)
    : savePostEndorsement(db, res, { post_id: 41, user_id: 7, value,
        data: {}, user_agent: "browser", ip_address: "127.0.0.1" }, 3);
  for (const [initial, next, policy] of [
    [0, 1, {}], [0, 1, { canVote: "true" }], [-1, 1, { canVote: false }],
    [0, -1, { canVote: true, hideDownVoteForPost: true }],
    [1, -1, { canVote: true, hideDownVoteForPost: true }],
    [1, -1, { canVote: false }], [1, 0, { canVote: false }], [-1, 0, null],
  ] as const) {
    settings = policy;
    vote.value = initial;
    assert.equal(await submit(next), null);
    assert.equal(vote.value, initial);
    assert.deepEqual(events.splice(0), [
      ...(!next || initial === 1 ? [] : ["reserve"]), "settings", "commit", 409, "GROUP_VOTING_CLOSED",
    ]);
  }
  // Hiding downvotes does not prevent removing one. An exhausted quota
  // must not prevent a switch away from a positive vote either.
  settings = { canVote: true, hideDownVoteForPost: true, maxNumberOfGroupVotes: 1 };
  assert.ok(await submit(0));
  assert.equal(vote.value, 0);
  assert.deepEqual(events.splice(0), ["settings", "saved", "count", "commit"]);
  settings = { canVote: true, maxNumberOfGroupVotes: 1 };
  vote.value = 1;
  assert.ok(await submit(-1));
  assert.equal(vote.value, -1);
  assert.deepEqual(events, ["settings", "saved", "count", "commit"]);
});

test("a guarded removal compares the reviewed vote after both locks, before any save", async () => {
  const tx = { LOCK: Transaction.LOCK } as Transaction;
  const events: string[] = [];
  const errors: unknown[] = [];
  let next: number | undefined;
  let current = 1;
  const db = {
    Group: { async findOne() { return { ...openGroup, configuration: { canVote: true } }; } },
    sequelize: { async transaction(run: (tx: Transaction) => Promise<unknown>) {
      const result = await run(tx);
      events.push("commit");
      return result;
    } },
    Post: { async findOne(options: { where: unknown; transaction: Transaction; lock: string }) {
      assert.deepEqual(options.where, { id: 41, group_id: 3 });
      assert.equal(options.transaction, tx);
      assert.equal(options.lock, tx.LOCK.UPDATE);
      // Another device committed a change while we waited on the post.
      events.push("post");
      current = next ?? 0;
      return { id: 41, async increment(delta: unknown, { transaction }: { transaction: Transaction }) {
        assert.equal(transaction, tx);
        assert.deepEqual(delta, {
          counter_endorsements_up: next === 1 ? -1 : 0,
          counter_endorsements_down: next === -1 ? -1 : 0,
        });
        events.push("count");
      } };
    } },
    Endorsement: { async findOne(options: { where: unknown; transaction: Transaction; lock: string }) {
      assert.deepEqual(options.where, { post_id: 41, user_id: 7 });
      assert.equal(options.transaction, tx);
      assert.equal(options.lock, tx.LOCK.UPDATE);
      events.push("vote");
      if (next === undefined) return null;
      return {
        value: current,
        async save({ transaction }: { transaction: Transaction }) {
          assert.equal(transaction, tx);
          events.push("save");
          current = this.value;
        },
      };
    } },
  } as unknown as Parameters<typeof removePostEndorsement>[0];
  const res = {
    req,
    locals: { reviewedPost: { id: 41, group_id: 3, visibleGroup: () => { throw new Error("Unexpected group check"); } } },
    status(code: number) { errors.push(code); return this; },
    json(body: unknown) { errors.push(body); },
  } as unknown as Response;
  for (const direction of [1, -1]) {
    for (next of [-direction, 0, undefined]) {
      assert.equal(await removePostEndorsement(db, res, 41, 7, direction, 3), null);
      assert.deepEqual(events.splice(0), ["post", "vote", "commit"]);
      assert.deepEqual(errors.splice(0), [409, { code: "PENDING_VOTE_CHANGED" }]);
      assert.equal(current, next ?? 0);
    }
    next = direction;
    const removed = await removePostEndorsement(db, res, 41, 7, direction, 3);
    assert.equal(removed?.oldEndorsementValue, direction);
    assert.equal(removed?.endorsement.value, 0);
    assert.equal(current, 0);
    assert.deepEqual(events.splice(0), ["post", "vote", "save", "count", "commit"]);
    assert.deepEqual(errors, []);
  }
});

test("an ordinary removal reads after a guarded removal and counts the transition only once", async () => {
  const tx = { LOCK: Transaction.LOCK } as Transaction;
  const events: string[] = [];
  let selection = -1;
  let tail = Promise.resolve();
  type Lookup = { where: unknown; transaction: Transaction; lock: string };
  const db = {
    Group: { async findOne() { return { ...openGroup, configuration: { canVote: true } }; } },
    sequelize: { transaction(run: (transaction: Transaction) => Promise<unknown>) {
      const result = tail.then(() => run(tx));
      tail = result.then(() => { events.push("commit"); });
      return result;
    } },
    Post: { async findOne(options: Lookup) {
      assert.deepEqual(options.where, { id: 41, group_id: 3 });
      assert.equal(options.transaction, tx);
      assert.equal(options.lock, tx.LOCK.UPDATE);
      events.push("post");
      return { async increment(delta: unknown, { transaction }: { transaction: Transaction }) {
        assert.equal(transaction, tx);
        assert.deepEqual(delta, { counter_endorsements_up: 0, counter_endorsements_down: -1 });
        events.push("count");
      } };
    } },
    Endorsement: { async findOne(options: Lookup) {
      assert.deepEqual(options.where, { post_id: 41, user_id: 7 });
      assert.equal(options.transaction, tx);
      assert.equal(options.lock, tx.LOCK.UPDATE);
      events.push("vote");
      return { value: selection, async save({ transaction }: { transaction: Transaction }) {
        assert.equal(transaction, tx);
        selection = this.value;
        events.push("save");
      } };
    } },
  } as unknown as Parameters<typeof removePostEndorsement>[0];
  const guarded = { req, locals: { reviewedPost: { id: 41, group_id: 3 } } } as unknown as Response;
  const ordinary = { req, locals: {} } as unknown as Response;
  const results = await Promise.all([
    removePostEndorsement(db, guarded, 41, 7, -1, 3),
    removePostEndorsement(db, ordinary, 41, 7, undefined, 3),
  ]);
  assert.deepEqual(results.map(result => result?.oldEndorsementValue), [-1, 0]);
  assert.equal(selection, 0);
  assert.deepEqual(events.splice(0), ["post", "vote", "save", "count", "commit", "post", "vote", "commit"]);
  selection = -1;
  const result = await removePostEndorsement(db, ordinary, 41, 7, undefined, 3);
  assert.equal(result?.oldEndorsementValue, -1);
  assert.equal(result?.endorsement.value, 0);
  assert.deepEqual(events, ["post", "vote", "save", "count", "commit"]);
});

test("guarded arguments enforce the locked group's debate, direction and recording settings", async () => {
  const tx = { LOCK: Transaction.LOCK } as Transaction;
  let configuration: YpGroupConfiguration | null = {};
  let admin = false;
  const events: unknown[] = [];
  const db = {
    sequelize: { async transaction(run: (tx: Transaction) => Promise<unknown>) {
      const result = await run(tx);
      events.push("commit");
      return result;
    } },
    Post: { async findOne() { events.push("post"); return { id: 41 }; } },
    Group: { async findOne({ where, transaction, lock }: { where: unknown; transaction: Transaction; lock: string }) {
      assert.equal(transaction, tx);
      assert.equal(lock, tx.LOCK.NO_KEY_UPDATE);
      assert.deepEqual(where, { id: 3 });
      events.push("settings");
      return { ...openGroup, configuration, async hasGroupAdmin(id: number, options: { transaction: Transaction; lock: string }) {
        assert.equal(id, 7);
        assert.equal(options.transaction, tx);
        assert.equal(options.lock, tx.LOCK.SHARE);
        events.push("admin");
        return admin;
      } };
    } },
  } as unknown as Parameters<typeof savePostContribution>[0];
  const res = {
    req,
    locals: { reviewedPost: { id: 41, group_id: 3 } },
    status(code: number) { events.push(code); return this; },
    json(body: { code: string }) { events.push(body.code); },
  } as unknown as Response;
  const point = {
    async save({ transaction }: { transaction: Transaction }) {
    assert.equal(transaction, tx);
    events.push("saved");
    return this;
  } } as unknown as Model;
  const submit = (input: { value: number; audioId?: number; videoId?: number }) =>
    savePostContribution(db, res, { id: 41, group_id: 3, user_id: 7 }, input,
      ({ transaction }) => point.save({ transaction }));
  for (const [policy, input] of [
    [{ disableDebate: true }, { value: 1 }], [{ hideDebate: true }, { value: -1 }],
    [{ hidePointFor: true }, { value: 1 }], [{ hidePointAgainst: true }, { value: -1 }],
    [{ allowPointAudioUploads: false }, { value: 1, audioId: 12 }],
    [{ allowPointAudioUploads: true }, { value: -1, audioId: 12, videoId: 13 }],
    [{}, { value: 1, videoId: 13 }], [{}, { value: 0 }],
  ] as const) {
    configuration = policy;
    assert.equal(await submit(input), null);
    assert.deepEqual(events.splice(0), ["post", "settings", "commit", 409, "GROUP_DEBATE_CLOSED"]);
  }
  configuration = { disableDebate: true, allowAdminsToDebate: true };
  // Only the authenticated author on the server-built point can qualify.
  const forged = { value: 1, user_id: 99, isAdmin: true };
  assert.equal(await submit(forged), null);
  assert.deepEqual(events.splice(0), ["post", "settings", "admin", "commit", 409, "GROUP_DEBATE_CLOSED"]);
  admin = true;
  assert.equal(await submit({ value: -1 }), point);
  assert.deepEqual(events.splice(0), ["post", "settings", "admin", "saved", "commit"]);
  for (const restriction of [
    { hideDebate: true }, { hidePointFor: true }, { allowAdminsToDebate: false },
  ]) {
    configuration = { disableDebate: true, allowAdminsToDebate: true, ...restriction };
    assert.equal(await submit({ value: 1 }), null);
    assert.ok(!events.includes("saved"));
    events.length = 0;
  }
  configuration = { disableDebate: true, allowAdminsToDebate: true };
  assert.equal(await submit({ value: -1, videoId: 4 }), null);
  assert.ok(!events.includes("saved"));
  events.length = 0;
  admin = false;
  assert.equal(await submit({ value: -1 }), null);
  assert.deepEqual(events.splice(0), ["post", "settings", "admin", "commit", 409, "GROUP_DEBATE_CLOSED"]);
  configuration = { hidePointFor: true, allowPointAudioUploads: true };
  assert.equal(await submit({ value: -1, audioId: 12 }), point);
  assert.deepEqual(events.splice(0), ["post", "settings", "saved", "commit"]);
  configuration = null;
  assert.equal(await submit({ value: 1 }), point);
  assert.deepEqual(events, ["post", "settings", "saved", "commit"]);
});

test("pending writes require the reviewed owner and group through persistence", async (t) => {
  let account: number | undefined = 7;
  const writes: string[] = [];
  const transaction = { LOCK: Transaction.LOCK } as Transaction;
  let group = 3;
  let visible = true;
  let revokeOnMove = false;
  let authorId = 6;
  let publicGroup = false;
  let controllers = 0;
  let moveBeforeSave = false;
  let locked = false;
  const db = {
    Group: { ACCESS_PUBLIC: 0, async findOne() { return { ...openGroup, configuration: {} }; } }, Community: {},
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
  const visibleGroup = createVisiblePostGroupLookup(db, async (candidate, req) => {
    assert.equal(candidate.id, group);
    assert.deepEqual(req.user, { id: account });
    return visible;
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
      if (!await savePostContribution(db, res, { id: 8, group_id: 3, user_id: 7 }, req.body,
        ({ transaction }) => record.save({ transaction }))) return;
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
      if (path.endsWith("/endorse")) {
        for (const value of [0, 2, -2]) {
          assert.equal((await send(method, path, "7", "3", { post_id: 8, value })).status, 400);
        }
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
