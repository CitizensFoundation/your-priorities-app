import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runInThisContext } from "node:vm";
import test from "node:test";
import express from "express";
import session from "express-session";
import { issuePasswordReset, passwordResetDigest } from "../src/utils/authSecrets.js";

function loadFixtureModule<T>(relative: string, dependencies: Map<string, unknown>): T {
  const filename = fileURLToPath(new URL(relative, import.meta.url));
  const require = createRequire(filename);
  const module = { exports: {} };
  const load = (id: string) => dependencies.has(id) ? dependencies.get(id) : require(id);
  runInThisContext(Module.wrap(readFileSync(filename, "utf8")), { filename })(
    module.exports, load, module, filename, dirname(filename));
  return module.exports as T;
}

// The application's router, parsers, sessions and reset handlers run against fixture models.
function fixtureRouter(models: object) {
  const next: express.RequestHandler = (_req, _res, next) => next();
  const dependencies = new Map<string, unknown>([
    ["../models/index.cjs", models],
    ["../authorization.cjs", { can: () => next, isLoggedIn: next, isLoggedInNoAnonymousCheck: next }],
    ["../services/workers/queue.cjs", {}],
    ["../services/engine/analytics/plausible/manager.cjs", {}],
    ["../services/engine/moderation/get_moderation_items.cjs", {}],
    ["../services/engine/moderation/process_moderation_items.cjs", {}],
  ]);
  return loadFixtureModule<express.Router>("../src/controllers/users.cjs", dependencies);
}

test("reset handles require their session, bearer tokens require same-origin JSON, and malformed requests are harmless", async t => {
  const token = "e".repeat(64);
  const digest = passwordResetDigest(token)!;
  let pending = digest;
  let logins = 0;
  const user = { id: 5, dataValues: {}, createPasswordHash() {} };
  const empty = { findAll: async () => [] };
  const scheduled: string[] = [];
  const prior = { SESSION_SECRET: process.env.SESSION_SECRET, YP_PASSWORD_RECOVERY_ORIGIN: process.env.YP_PASSWORD_RECOVERY_ORIGIN,
    YP_PASSWORD_RECOVERY_ISSUANCE_ENABLED: process.env.YP_PASSWORD_RECOVERY_ISSUANCE_ENABLED };
  process.env.SESSION_SECRET = "fixture-session";
  process.env.YP_PASSWORD_RECOVERY_ORIGIN = "https://accounts.example";
  delete process.env.YP_PASSWORD_RECOVERY_ISSUANCE_ENABLED;
  t.after(() => { for (const [key, value] of Object.entries(prior)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  } });
  const router = fixtureRouter({
    User: {
      findOne: async ({ where }: { where: { reset_password_verifier?: string; id?: number } }) =>
        where.id === user.id || where.reset_password_verifier === pending ? user : undefined,
      update: async () => { pending = ""; return [1]; },
    },
    Endorsement: empty, PointQuality: empty, Rating: empty,
    AcActivity: { createActivity: (_: unknown, done: () => void) => done(),
      createPasswordRecovery: async (email: string) => { scheduled.push(email); } },
  });
  const app = express();
  app.use(express.json({ strict: false }), express.urlencoded({ extended: false }),
    session({ secret: "fixture-session", resave: false, saveUninitialized: false }));
  app.use((req, _res, next) => {
    Object.assign(req, { ypDomain: { id: 1 }, logIn: (_: unknown, done: () => void) => { logins++; done(); } });
    next();
  });
  app.use("/api/users", router);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: string, headers: Record<string, string> = {}) => fetch(origin + "/api/users/" + path, {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body,
  });
  const json = JSON.stringify({ token, password: "fixture-password" });
  for (const path of ["forgot_password", "reset/prepare", "reset"]) {
    for (const [body, type] of [["null", "application/json"], ["", "text/plain"], ["[]", "application/json"]]) {
      assert.equal((await post(path, body, { "Content-Type": type })).status, 400);
    }
  }
  for (const path of ["reset/prepare", "reset"]) {
    assert.equal((await post(path, new URLSearchParams({ token, password: "fixture" }).toString(),
      { "Content-Type": "application/x-www-form-urlencoded" })).status, 400);
    for (const headers of [{ Origin: "https://other.example" }, { Origin: "null" }, { "Sec-Fetch-Site": "cross-site" }]) {
      assert.equal((await post(path, json, headers)).status, 400);
    }
  }
  const prepared = await post("reset/prepare", JSON.stringify({ token }), { Origin: origin });
  const cookie = prepared.headers.getSetCookie()[0].split(";")[0];
  const { handle } = await prepared.json();
  assert.ok(handle);
  const bound = "reset/" + handle;
  assert.deepEqual(await (await post(bound, json)).json(), { error: "not_found" });
  assert.deepEqual(await (await post("reset/wrong", json, { Cookie: cookie })).json(), { error: "not_found" });
  assert.deepEqual(await (await fetch(origin + "/api/users/" + bound)).json(), { error: "not_found" });
  assert.equal((await post(bound, "null", { Cookie: cookie })).status, 400);
  assert.equal((await post(bound, json, { Cookie: cookie, Origin: "https://other.example" })).status, 400);
  assert.equal(logins, 0);
  assert.equal((await (await post(bound, "password=fixture", { Cookie: cookie, Origin: origin,
    "Content-Type": "application/x-www-form-urlencoded" })).json()).id, 5);
  assert.equal(logins, 1);
  pending = digest;
  assert.equal((await (await post("reset", json)).json()).id, 5);
  assert.equal(logins, 2);
  for (const email of ["known@example.test", "unknown@example.test"]) {
    assert.equal((await post("forgot_password", JSON.stringify({ email }))).status, 503);
  }
  assert.equal(scheduled.length, 0);
  process.env.YP_PASSWORD_RECOVERY_ISSUANCE_ENABLED = "true";
  for (const email of ["known@example.test", "unknown@example.test"]) {
    assert.equal((await post("forgot_password", JSON.stringify({ email }))).status, 200);
  }
  assert.deepEqual(scheduled, ["known@example.test", "unknown@example.test"]);
});


test("recovery workers hand off a reference and render a link only for the current request", async () => {
  const reset = issuePasswordReset(15, "fixture-key");
  const user = { id: 15, name: "Fixture", email: "user@example.test", default_locale: "en",
    reset_password_token: null, reset_password_verifier: reset.digest as string | null, reset_password_expires: reset.expires,
    setLocale: (_i18n: unknown, _domain: unknown, _community: unknown, done: () => void) => done() };
  const domain = { name: "Fixture", domain_name: "example.test" };
  const notification = { id: 2, user_id: 15, type: "notification.password.recovery",
    AcActivities: [{ id: 1, Domain: domain, Community: { name: "Fixture" }, object: { reference: reset.reference } }] };
  const models = { User: { findOne: async () => user, findByPk: async () => user },
    AcNotification: { findOne: async () => notification }, Post: { unscoped: () => ({}) }, Point: { unscoped: () => ({}) } };
  const jobs: Record<string, unknown>[] = [];
  const mails: { token: string }[] = [];
  type Done = (error?: Error) => void;
  const finish = (work: (done: Done) => void) => new Promise<void>((resolve, reject) =>
    work(error => error ? reject(error) : resolve()));
  const dependencies = new Map<string, unknown>([
    ["../../models/index.cjs", models], ["../../utils/logger.cjs", { info() {}, error() {} }],
    ["../utils/airbrake.cjs", null], ["../utils/i18n.cjs", {}],
    ["../engine/notifications/post_delivery.cjs", {}], ["../engine/notifications/point_delivery.cjs", {}],
    ["../engine/notifications/process_general_notifications.cjs", {}],
    ["./queue.cjs", { add: async (name: string, data: Record<string, unknown>, priority: string, opts: { jobId: string }) => {
      assert.equal(name, "password-recovery"); assert.equal(data.step, "email");
      assert.equal(priority, "now"); assert.equal(opts.jobId, "recovery-email-1");
      jobs.push(data);
    } }],
    ["../engine/notifications/emails_utils.cjs", { sendOneEmail: (mail: { token: string }, done: Done) => { mails.push(mail); done(); } }],
  ]);
  const delivery = loadFixtureModule<{ process(job: { id: number }, done: Done): void }>(
    "../src/services/workers/notification_delivery.cjs", dependencies);
  const email = loadFixtureModule<{ sendOne(job: object, done: Done, keys: string[]): void }>(
    "../src/services/workers/email.cjs", dependencies);
  await finish(done => delivery.process({ id: 2 }, done));
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0].user, { id: 15 });
  assert.equal(jobs[0].token, undefined);
  await assert.rejects(finish(done => email.sendOne(jobs[0], done, ["wrong-key"])), /signing keys/);
  await finish(done => email.sendOne(jobs[0], done, ["new-key", "fixture-key"]));
  assert.equal(passwordResetDigest(mails[0].token), reset.digest);
  user.reset_password_verifier = null;
  await finish(done => email.sendOne(jobs[0], done, ["fixture-key"]));
  assert.equal(mails.length, 1);
});
