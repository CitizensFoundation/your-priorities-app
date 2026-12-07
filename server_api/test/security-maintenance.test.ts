import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import Transport from "winston-transport";
import { Sequelize, DataTypes, ValidationError, ValidationErrorItem } from "sequelize";
import apiLogger from "../src/utils/loggerTs.js";
import { loadVmAgentConfig } from "../src/liveWorkflows/vm/config.js";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import session from "express-session";
import { issuePasswordReset, passwordResetDigest, passwordResetForDelivery, recoveryOrigin, sessionSecrets } from "../src/utils/authSecrets.js";
import { authenticationRequest, checkSsoLogging, privateActivityLocation, redactAuthMetadata, requestLogPath } from "../src/utils/authLogging.js";
import { applicationPostgresConfig, developmentPostgresConnection, postgresConfig, redisClientOptions, redisOptions, smtpOptions } from "../src/utils/connectionPolicy.js";
import { recoveryPoolId } from "../src/utils/recoveryQueue.js";
import { workerEndpoint } from "../src/liveWorkflows/vm/endpoint.js";
import { SecretBox } from "../src/liveWorkflows/secrets.js";
import { rotateWorkflowSecrets } from "../src/liveWorkflows/rotateSecrets.js";
import { MemoryWorkflowStore } from "../src/liveWorkflows/tests/memoryStore.js";
import type { WorkflowTransaction } from "../src/liveWorkflows/store.js";

test("remote clients require TLS and preserve valid local socket and credential options", () => {
  assert.throws(() => postgresConfig("postgres://db.example/db?sslmode=disable"), /loopback/);
  assert.throws(() => postgresConfig("postgres://db.example/db?sslmode=no-verify"));
  assert.throws(() => postgresConfig("postgres://db.example/db?connectionString=unused"));
  assert.deepEqual(postgresConfig("postgres://user:p%40ss@db.example/db?sslmode=require", {}).ssl, { rejectUnauthorized: true });
  assert.equal(postgresConfig("postgres://localhost/db?sslmode=disable", {}).ssl, false);
  assert.equal(postgresConfig("postgres://db.example/db?query_timeout=5000", {}).query_timeout, 5000);
  assert.throws(() => redisOptions("redis://cache.example"));
  assert.equal(redisOptions("rediss://alice:p%40ss@cache.example/3", {}).password, "p@ss");
  assert.deepEqual(redisOptions("rediss://cache.example", {}).tls, { rejectUnauthorized: true, servername: "cache.example" });
  assert.deepEqual(redisClientOptions("unix://user:pass@/tmp/redis.sock?db=2"), {
    username: "user", password: "pass", database: 2, socket: { path: "/tmp/redis.sock" },
  });
  assert.deepEqual(redisClientOptions("/tmp/a%20b.sock?db=2"), {
    username: undefined, password: undefined, database: 2, socket: { path: "/tmp/a%20b.sock" },
  });
  assert.throws(() => redisOptions("//other.example/redis"));
  assert.throws(() => redisOptions("/tmp/redis.sock?db=-2"));
  assert.throws(() => smtpOptions("smtp.example", 587, { SMTP_ALLOW_PLAINTEXT: "true" }));
  assert.equal(smtpOptions("smtp.example", 587, { SMTP_ACCEPT_INVALID_CERT: "true" }).requireTLS, true);
  assert.equal(smtpOptions("smtp.example", 465, {}).secure, true);
  assert.equal(smtpOptions("127.0.0.1", 25, { SMTP_ALLOW_PLAINTEXT: "true" }).requireTLS, false);
  for (const scheme of ["http", "ws"]) {
    const secure = scheme === "ws" ? "wss:" : "https:";
    for (const host of ["worker.example", "localhost.example", "0.0.0.0"]) {
      assert.throws(() => workerEndpoint(`${scheme}://${host}`, secure));
    }
    assert.equal(workerEndpoint(`${scheme}://[::1]:4242`, secure).port, "4242");
  }
});

test("password reset jobs carry a reference that cannot redeem a reset, and old signing keys allow delivery", () => {
  const request = issuePasswordReset(45, "old-test-key");
  const user = { id: 45, reset_password_token: null, reset_password_verifier: request.digest, reset_password_expires: request.expires };
  const token = passwordResetForDelivery(user, request.reference, ["new-test-key", "old-test-key"]);
  assert.ok(token);
  assert.equal(passwordResetDigest(token), request.digest);
  assert.notEqual(passwordResetDigest(request.reference), request.digest);
  assert.equal(passwordResetDigest(request.digest), undefined);
  assert.equal(passwordResetDigest("a".repeat(40)), undefined);
  assert.ok(request.expires.getTime() - Date.now() <= 30 * 60_000);
  assert.equal(passwordResetForDelivery({ ...user, id: 46 }, request.reference, ["old-test-key"]), undefined);
  assert.equal(passwordResetForDelivery({ ...user, reset_password_expires: new Date(0) }, request.reference, ["old-test-key"]), undefined);
  assert.equal(passwordResetForDelivery({ ...user, reset_password_verifier: null }, request.reference, ["old-test-key"]), undefined);
  assert.equal(passwordResetForDelivery({ ...user, reset_password_token: "old-request" }, request.reference, ["old-test-key"]), undefined);
  assert.equal(passwordResetForDelivery(user, issuePasswordReset(45, "old-test-key").reference, ["old-test-key"]), undefined);
  for (const url of ["/API/Users/auth/OIDC/callback?code=private", "/api/users/auth/audkenni-rest/poll/private",
    "/api/users/reset/handle", "/user/reset_password", "/api/users/missingEmail/linkAccounts"]) {
    assert.equal(authenticationRequest(url), true);
  }
  assert.equal(authenticationRequest("/api/posts/3"), false);
  assert.throws(() => checkSsoLogging({ DEBUG_PASSPORT_SSO: "YES" }));
  assert.deepEqual(redactAuthMetadata({
    user: { id: 45, name: "Private" }, nested: [{ reset_password_token: "private", nationalRegisterId: "private" }],
  }, "meta"), { user: { id: 45 }, nested: [{ reset_password_token: "[redacted]", nationalRegisterId: "[redacted]" }] });
});

test("an existing signed session survives rollover and gets a cookie valid after retirement", async t => {
  const app = express();
  const store = new session.MemoryStore();
  const middleware = (secret: string[]) => session({ secret, rolling: secret.length > 1, store, resave: false, saveUninitialized: false });
  let handler = middleware(["old-test-secret"]);
  app.use((req, res, next) => handler(req, res, next));
  app.get("/login", (req, res) => { Object.assign(req.session, { account: 9 }); res.end(); });
  app.get("/", (req, res) => res.json(req.session));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const old = (await fetch(base + "/login")).headers.getSetCookie()[0].split(";")[0];
  handler = middleware(sessionSecrets({ SESSION_SECRET: "new-test-secret", SESSION_PREVIOUS_SECRETS: '["old-test-secret"]' }));
  const overlap = await fetch(base, { headers: { Cookie: old } });
  assert.equal((await overlap.json()).account, 9);
  const current = overlap.headers.getSetCookie()[0].split(";")[0];
  assert.notEqual(old, current);
  handler = middleware(["new-test-secret"]);
  assert.equal((await (await fetch(base, { headers: { Cookie: current } })).json()).account, 9);
  assert.equal((await (await fetch(base, { headers: { Cookie: old } })).json()).account, undefined);
});

test("rotation re-encrypts legacy accounts, current connector bindings and each frozen run snapshot", async () => {
  const old = randomBytes(32);
  const current = randomBytes(32).toString("base64");
  const box = new SecretBox(current, [old.toString("base64")], "v1");
  const onlyCurrent = new SecretBox(current);
  const previous = new SecretBox(old.toString("base64"));
  const store = new MemoryWorkflowStore();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", old, iv);
  cipher.setAAD(Buffer.from("account:9:acct"));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify("account-secret")), cipher.final()]);
  const legacy = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
  await store.create({ groupId: 12 } as YpWorkflowState);
  const aad = "connector:12:binding";
  await store.transact(12, async tx => {
    await tx.put("account", "9", { id: "acct", userId: 9, sealed: legacy });
    await tx.put("connector", "binding", { binding: { id: "binding" }, secret: previous.seal("new-binding", aad) });
    await tx.put("run-connector", "run:binding", { binding: { id: "binding" }, secret: previous.seal("frozen-binding", aad) });
  });
  assert.equal(await rotateWorkflowSecrets(store, box), 3);
  assert.equal(await rotateWorkflowSecrets(store, box), 0);
  await store.transact(12, async tx => {
    assert.equal(onlyCurrent.open((await tx.get<{sealed: string}>("account", "9"))!.sealed, "account:9:acct"), "account-secret");
    for (const [kind, key, expected] of [["connector", "binding", "new-binding"], ["run-connector", "run:binding", "frozen-binding"]]) {
      const { secret } = (await tx.get<{secret: string}>(kind, key))!;
      assert.equal(onlyCurrent.open(secret, aad), expected);
      assert.throws(() => onlyCurrent.open(secret, aad + ":different"));
      assert.throws(() => previous.open(secret, aad));
      const parts = secret.split(".");
      const bytes = Buffer.from(parts[2], "base64");
      bytes[12] ^= 1;
      assert.throws(() => onlyCurrent.open([parts[0], parts[1], bytes.toString("base64")].join("."), aad));
    }
  });
});

test("Auðkenni matches new and existing users without logging identity claims", async t => {
  const { createRequire } = await import("node:module");
  const require = createRequire(import.meta.url);
  const logger = require("../src/utils/logger.cjs");
  const logs: unknown[][] = [];
  t.mock.method(logger, "info", (...fields) => logs.push(fields));
  const User = class {};
  const profile = { nationalRegisterId: "private-id-fixture", name: "Private name", idToken: "private-provider-token" };
  const req = { ypDomain: { configuration: {} } };
  let stored: { id: number; ssn: string } | undefined;
  const db = {
    define: () => User,
    models: { AcNotification: { defaultNotificationSettings: {} }, User: {
      async findOne(options: { where: { ssn: string }; logging: boolean }) {
        assert.equal(options.logging, false);
        assert.equal(options.where.ssn, profile.nationalRegisterId);
        return stored;
      },
      async create(values: { ssn: string }, options: { logging: boolean }) {
        assert.equal(options.logging, false);
        assert.equal(values.ssn, profile.nationalRegisterId);
        return stored = { id: 7, ssn: values.ssn };
      },
    } },
  };
  const model = require("../src/models/user.cjs")(db, require("sequelize").DataTypes);
  for (let i = 0; i < 2; i++) {
    const user = await new Promise<{ id: number }>((resolve, reject) =>
      model.serializeOidcUser(profile, req, (error: Error | null, user: { id: number }) => error ? reject(error) : resolve(user)));
    assert.equal(user.id, 7);
  }
  assert.ok(logs.length > 0);
  for (const value of Object.values(profile)) assert.ok(!JSON.stringify(logs).includes(value));
});

test("a workspace edit commits between rotation pages and survives a retry", async () => {
  const backing = new MemoryWorkflowStore();
  const old = randomBytes(32).toString("base64");
  const box = new SecretBox(randomBytes(32).toString("base64"), [old], "v1");
  const aad = "connector:8:binding";
  const legacy = new SecretBox(old).seal("before", aad);
  const updated = { binding: { id: "binding" }, secret: box.seal("edited", aad) };
  await backing.create({ groupId: 8 } as YpWorkflowState);
  await backing.transact(8, async tx => {
    for (let i = 0; i < 65; i++) await tx.put("run-connector", String(i).padStart(2, "0"),
      { binding: { id: "binding" }, secret: legacy });
  });
  const pages: number[] = [];
  const store = {
    groups: () => backing.groups(), create: backing.create.bind(backing), events: backing.events.bind(backing),
    async transact<T>(group: number, work: (tx: WorkflowTransaction) => Promise<T>) {
      let firstPage = false;
      const result = await backing.transact(group, tx => work({ ...tx, credentials: async (kind, after, limit) => {
        const page = await tx.credentials(kind, after, limit);
        if (kind === "run-connector") {
          pages.push(page.length);
          firstPage = after === "";
        }
        return page;
      } }));
      if (firstPage) await backing.transact(group, tx => tx.put("run-connector", "64", updated));
      return result;
    },
  };
  assert.equal(await rotateWorkflowSecrets(store, box), 64);
  assert.deepEqual(pages, [64, 1]);
  assert.deepEqual(await backing.transact(8, tx => tx.get("run-connector", "64")), updated);
  assert.equal(await rotateWorkflowSecrets(backing, box), 0);
});

test("VM HTTP and WebSocket clients reach loopback directly with Node's environment proxy enabled", async t => {
  const hostId = "55555555-5555-4555-8555-555555555555";
  const received: string[] = [];
  const server = createServer((req, res) => {
    received.push(req.url!);
    res.end(JSON.stringify({ ok: true, vmHostId: hostId, messageType: "vm.heartbeat" }));
  });
  const sockets = new WebSocketServer({ server });
  sockets.on("connection", socket => socket.on("message", raw => {
    const hello = JSON.parse(raw.toString());
    received.push(hello.messageType);
    socket.send(JSON.stringify({ protocol: hello.protocol, ts: new Date().toISOString(), messageType: "vm.broker.hello.ack",
      ok: true, data: { ok: true, vmHostId: hostId, connectionId: "fixture" } }));
  }));
  server.listen(0, "127.0.0.1");
  t.after(() => { sockets.close(); server.close(); });
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  const proxy = "http://127.0.0.1:1";
  const script = `
    import { setTimeout as wait } from "node:timers/promises";
    const root = process.env.YP_TEST_VM_BUILD || "./src/liveWorkflows/vm";
    const { VmAgentApiClient } = await import(root + "/apiClient.js");
    const { VmAgentBrokerClient } = await import(root + "/brokerClient.js");
    const base = "127.0.0.1:" + process.env.YP_TEST_VM_PORT;
    const token = "fixture";
    const api = new VmAgentApiClient({ apiBaseUrl: "http://" + base, token });
    await api.sendEvent("vm.heartbeat", {});
    const broker = new VmAgentBrokerClient({ wsUrl: "ws://" + base, token, vmHostId: process.env.YP_TEST_VM_ID,
      capabilities: {}, commandRouter: {} });
    broker.start();
    try {
      const deadline = AbortSignal.timeout(3000);
      while (!broker.isConnected()) await wait(10, undefined, { signal: deadline });
    } finally { await broker.close(); }
  `;
  await promisify(execFile)(process.execPath, ["--use-env-proxy", "--import", "tsx", "--input-type=module", "-e", script], {
    env: { ...process.env, YP_TEST_VM_ID: hostId, YP_TEST_VM_PORT: String(port), NODE_USE_ENV_PROXY: "1",
      http_proxy: proxy, HTTP_PROXY: proxy, https_proxy: proxy, HTTPS_PROXY: proxy, NO_PROXY: "", no_proxy: "" }, timeout: 12000,
  });
  assert.deepEqual(received, ["/api/live-workflows/vm/events", "vm.broker.hello"]);
});

test("PostgreSQL chooses one effective host and supports pg socket authorities", () => {
  const env = { DATABASE_URL: "postgres://primary/production", YP_DEV_DATABASE_NAME: "workbench",
    YP_DEV_DATABASE_HOST: "development", YP_DEV_DATABASE_USERNAME: "local" };
  assert.equal(applicationPostgresConfig(env).database, "workbench");
  assert.equal(applicationPostgresConfig({ ...env, NODE_ENV: "production" }).database, "production");
  assert.deepEqual(developmentPostgresConnection({ PGHOST: "db.example" }), {
    host: "db.example", ssl: { rejectUnauthorized: true },
  });
  assert.deepEqual(developmentPostgresConnection({ PGHOST: "db.example", YP_DEV_DATABASE_HOST: "/tmp/pg" }), {
    host: "/tmp/pg", ssl: false,
  });
  const socket = postgresConfig("postgres://app:p%40ss@/yp?host=%2Fvar%2Frun%2Fpostgresql&sslmode=disable&port=5433", {});
  assert.equal(socket.host, "/var/run/postgresql");
  assert.equal(socket.password, "p@ss");
  assert.equal(socket.port, 5433);
  assert.equal(socket.ssl, false);
  assert.throws(() => postgresConfig("postgres://app@/yp?sslmode=disable"), /host/);
  assert.throws(() => postgresConfig("postgres://app@/yp?host=remote.example&sslmode=disable"), /loopback/);
  assert.deepEqual(postgresConfig("postgres://app@/yp?host=remote.example", {}).ssl, { rejectUnauthorized: true });
});

test("Policy Synth validates credentials before import and configures the clients ESM callers use", () => {
  const run = (url: string, code: string, extra = {}) => spawnSync(process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", code], {
      env: { ...process.env, NODE_ENV: "development", REDIS_AGENT_URL: url, REDIS_CA_FILE: "",
        YP_DEV_DATABASE_NAME: "fixture", YP_DEV_DATABASE_HOST: "db.example", DB_HOST: "", PGHOST: "other.example",
        PSQL_DB_NAME: "separate_agent_db", PSQL_DB_USER: "agent", ...extra },
      encoding: "utf8", timeout: 20000,
    });
  const boot = 'await import("./src/agents/policySynthConnections.ts");';
  const marker = "PRIVATE_URL_FIXTURE";
  const invalid = run("rediss://alice:" + marker + "@[invalid", boot);
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /Invalid Redis URL/);
  assert.ok(!(invalid.stderr + invalid.stdout).includes(marker));
  const badDb = run("redis://localhost", boot, { NODE_ENV: "production", DATABASE_URL: "postgres://fixture:" + marker + "@[invalid/db" });
  assert.notEqual(badDb.status, 0);
  assert.match(badDb.stderr, /Invalid DATABASE_URL/);
  assert.ok(!(badDb.stderr + badDb.stdout).includes(marker));
  const valid = run("rediss://cache.example/3", boot + `
    const { default: shared } = await import("@policysynth/agents/base/redisClient.js");
    const { simpleAgentRedis } = await import("@policysynth/agents/base/simpleAgent.js");
    const { sequelize } = await import("@policysynth/agents/dbModels/sequelize.js");
    for (const client of [shared, simpleAgentRedis]) {
      if (client.options.tls?.rejectUnauthorized !== true || client.options.db !== 3) process.exit(1);
    }
    const config = { ...sequelize.config };
    await sequelize.runHooks("beforeConnect", config);
    if (config.host !== "localhost" || config.dialectOptions?.ssl !== false ||
        config.database !== "separate_agent_db" || config.username !== "agent") process.exit(1);
    const remote = { ...config, host: "agent.example" };
    await sequelize.runHooks("beforeConnect", remote);
    if (remote.host !== "agent.example" || remote.dialectOptions?.ssl?.rejectUnauthorized !== true) process.exit(1);
    await sequelize.close();
  `);
  assert.equal(valid.status, 0, valid.stderr);
});

test("both application loggers sanitize model errors and private fields before transports", async t => {
  const cjs = createRequire(import.meta.url);
  const orm = new Sequelize({ dialect: "postgres", logging: false });
  t.after(() => orm.close());
  const User = orm.define("LogFixture", { encrypted_password: DataTypes.STRING, private_profile_data: DataTypes.JSONB });
  const marker = "PRIVATE_LOG_FIXTURE";
  const instance = User.build({ encrypted_password: marker, private_profile_data: { answers: [marker] } });
  const error = new ValidationError(marker, [new ValidationErrorItem(marker, "validation error", "password", marker, instance)]);
  for (const logger of [apiLogger, cjs("../src/utils/logger.cjs")]) {
    const original = [...logger.transports];
    const lines: string[] = [];
    class Capture extends Transport {
      log(info: Record<string | symbol, unknown>, done: () => void) {
        assert.equal(info[Symbol.for("splat")], undefined);
        lines.push(JSON.stringify(info), String(info[Symbol.for("message")]));
        done();
      }
    }
    logger.clear().add(new Capture());
    try {
      logger.error("Registration failed", { err: error, extra: Object.assign(Object.create(null), { ssn: marker }), user: { id: 9, private_profile_data: marker } });
      logger.error(error);
      logger.info("Invite Created", { inviteId: 18, nested: [{ invite_link: marker, inviteLink: marker, reset_password_verifier: marker }] });
      logger.error("Database error", error);
      await new Promise(resolve => setImmediate(resolve));
      assert.ok(lines.some(line => line.includes("Registration failed") && line.includes('"id":9')));
      assert.ok(lines.some(line => line.includes("ValidationError")));
      assert.ok(lines.some(line => line.includes('"inviteId":18')));
      assert.ok(lines.every(line => !line.includes(marker)));
    } finally {
      logger.clear();
      for (const transport of original) logger.add(transport);
    }
  }
  for (const path of ["/api/users/register", "/api/users/accept_invite/private", "/user/accept/invite/private",
    "/api/users/get_invite_info/private", "https://test.invalid/api/users/auth/audkenni-rest/poll/private"]) {
    assert.equal(requestLogPath(path), "[authentication]");
  }
  assert.equal(requestLogPath("/api/posts/42?token=private"), "/api/posts/42");
  for (const body of [{ url: "https://example.test/group/42?anonInvite=1&token=fixture" },
    { referrer: "https://example.test/user/accept/invite/fixture" }, { path_name: "/user/accept/invite/fixture" },
    { object: "/user/accept/invite/fixture" }, { originalQueryString: "token=fixture&anonInvite=1" }]) {
    assert.equal(privateActivityLocation(body), true);
  }
  assert.equal(privateActivityLocation({ url: "https://example.test/group/42?sort=new", referrer: "", object: "pageview" }), false);
});

test("approved recovery origins and stable worker pool identities", () => {
  assert.equal(recoveryOrigin({ YP_PASSWORD_RECOVERY_ORIGIN: "https://Accounts.Example:443/" }), "https://accounts.example");
  for (const origin of ["", "http://accounts.example", "https://user@accounts.example", "https://accounts.example/a/..",
    "https://accounts.example?path", "https://accounts.example/#value"]) {
    assert.throws(() => recoveryOrigin({ YP_PASSWORD_RECOVERY_ORIGIN: origin }), /approved HTTPS origin/);
  }
  const id = (redis: string, prefix: string, explicit?: string) => recoveryPoolId({
    REDIS_WORKER_URL: redis, MAIN_WORKER_QUEUE_NAME: prefix, YP_RECOVERY_QUEUE_POOL_ID: explicit,
  });
  assert.throws(() => id("redis://localhost", "one"), /YP_RECOVERY_QUEUE_POOL_ID/);
  assert.equal(id("rediss://:key1@cache.example/3", "one", "a"), id("rediss://:key2@cache.example/4", "one", "a"));
  assert.notEqual(id("rediss://cache.example", "one", "a"), id("rediss://cache.example", "two", "a"));
  assert.notEqual(id("redis://localhost", "one", "a"), id("redis://localhost", "one", "b"));
  assert.equal(id("rediss://a.example", "one", "central"), id("rediss://alias.example", "one", "central"));
});

test("workflow control URLs identify a real local listener and bracket IPv6", () => {
  const env = { YP_LIVE_WORKFLOW_API_BASE_URL: "https://api.example", YP_LIVE_WORKFLOW_VM_AGENT_TOKEN: "test" };
  const hosted = { ...env, YP_LIVE_WORKFLOW_VM_AGENT_CONTROL_BASE_URL: "https://control.example" };
  assert.throws(() => loadVmAgentConfig(hosted), /CONTROL_PORT/);
  const proxy = loadVmAgentConfig({ ...hosted, YP_LIVE_WORKFLOW_VM_AGENT_CONTROL_PORT: "4242" });
  assert.equal(proxy.controlHost, "127.0.0.1");
  assert.equal(proxy.controlBaseUrl, hosted.YP_LIVE_WORKFLOW_VM_AGENT_CONTROL_BASE_URL);
  for (const host of ["::1", "[::1]"]) {
    const local = loadVmAgentConfig({ ...env, YP_LIVE_WORKFLOW_VM_AGENT_CONTROL_HOST: host,
      YP_LIVE_WORKFLOW_VM_AGENT_CONTROL_PORT: "4242" });
    assert.equal(local.controlHost, "::1");
    assert.equal(workerEndpoint(local.controlBaseUrl!, "https:").href, "http://[::1]:4242/");
  }
});

test("the first workflow deployment still writes credentials the previous release can read", async () => {
  const key = randomBytes(32);
  const legacy = SecretBox.fromEnv({ YP_LIVE_WORKFLOW_AUTH_ENCRYPTION_KEY: key.toString("base64url") });
  const modern = new SecretBox(key.toString("base64"), [], "v1");
  const bytes = Buffer.from(legacy.seal("credential", "context"), "base64");
  const oldReader = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  oldReader.setAAD(Buffer.from("context"));
  oldReader.setAuthTag(bytes.subarray(12, 28));
  assert.equal(Buffer.concat([oldReader.update(bytes.subarray(28)), oldReader.final()]).toString(), '"credential"');
  assert.equal(legacy.open(modern.seal("credential", "context"), "context"), "credential");
  await assert.rejects(rotateWorkflowSecrets(new MemoryWorkflowStore(), legacy), /FORMAT=v1/);
});
