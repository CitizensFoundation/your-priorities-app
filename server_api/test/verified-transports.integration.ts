// Starts disposable loopback services. Requires OpenSSL, Redis with TLS, and PostgreSQL server tools.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import tls from "node:tls";
import net, { type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import pg from "pg";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { Queue, QueueEvents, Worker } from "bullmq";
import { DataTypes, QueryTypes, Sequelize } from "sequelize";
import { createClient } from "redis";
import { Redis } from "ioredis";
import nodemailer from "nodemailer";
import { migrateLiveWorkflows } from "../src/liveWorkflows/migrate.js";
import { SecretBox } from "../src/liveWorkflows/secrets.js";
import { SequelizeWorkflowStore } from "../src/liveWorkflows/store.js";
import { workspace } from "../src/liveWorkflows/tests/memoryStore.js";
import { runLocalMigrations } from "../src/migration.js";
import { advertiseRecoveryKeys, checkRecoverySigner, dispatchRecoveryOutbox, recoveryJobOptions, schedulePasswordRecovery } from "../src/utils/recoveryQueue.js";
import { consumePasswordReset } from "../src/utils/passwordRecovery.js";
import { recoveryProcessor, recoveryReadinessCheck } from "../src/services/workers/recoveryConsumer.js";
import { issuePasswordReset, passwordResetForDelivery, passwordResetDigest, RecoveryKeyConfigurationError, sessionSecrets } from "../src/utils/authSecrets.js";
import { postgresConfig, queueRedisOptions, redisClientOptions, redisOptions, sequelizePostgresConfig, smtpOptions } from "../src/utils/connectionPolicy.js";

const loopback = "127.0.0.1";
async function freePort() {
  const listener = net.createServer().listen(0, loopback);
  await once(listener, "listening");
  const port = (listener.address() as AddressInfo).port;
  await new Promise<void>((resolve, reject) => listener.close(err => err ? reject(err) : resolve()));
  return port;
}

// A minimal SMTP relay for the greeting, STARTTLS and QUIT used by transport.verify().
function smtpRelay(socket: net.Socket, secureContext: tls.SecureContext, secure: boolean) {
  const onData = (chunk: Buffer) => {
    const command = chunk.toString().trim().split(" ")[0];
    if (command === "EHLO") socket.write(secure ? "250 localhost\r\n" : "250-localhost\r\n250 STARTTLS\r\n");
    else if (command === "STARTTLS" && !secure) {
      socket.off("data", onData);
      socket.write("220 Ready\r\n", () => {
        const upgraded = new tls.TLSSocket(socket, { isServer: true, secureContext });
        smtpRelay(upgraded, secureContext, true);
      });
    } else socket.end("221 Bye\r\n");
  };
  socket.on("error", () => {});
  socket.on("data", onData);
}

test("PostgreSQL, Redis and SMTP clients verify trust, hostname and expiry", async t => {
  const dir = mkdtempSync(path.join(tmpdir(), "yp-tls-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (bin: string, args: string[]) => execFileSync(bin, args, { cwd: dir, stdio: "pipe" });
  const pgBin = execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim();
  const openssl = (...args: string[]) => run("openssl", args);
  const ca = path.join(dir, "ca.crt");
  const key = path.join(dir, "server.key");
  const cert = path.join(dir, "server.crt");
  const keyArgs = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes"];
  openssl("req", "-x509", ...keyArgs, "-subj", "/CN=YP test CA", "-days", "2", "-keyout", "ca.key", "-out", ca);
  openssl("req", "-new", ...keyArgs, "-subj", "/CN=localhost", "-keyout", key, "-out", "server.csr");
  chmodSync(key, 0o600);
  writeFileSync(path.join(dir, "extensions"), "subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n");
  const pgData = path.join(dir, "pg");
  run(path.join(pgBin, "initdb"), ["-D", pgData, "-A", "trust", "-U", "yp_test", "--no-locale"]);
  const pgPort = await freePort();
  const redisPort = await freePort();
  const pgCtl = (...args: string[]) => run(path.join(pgBin, "pg_ctl"), ["-D", pgData, "-w", ...args]);
  writeFileSync(path.join(pgData, "postgresql.auto.conf"),
    `listen_addresses='127.0.0.1'\nport=${pgPort}\nunix_socket_directories='${dir}'\nssl=on\nssl_cert_file='${cert}'\nssl_key_file='${key}'\n`);

  async function pgQuery(host: string, sequelize: boolean) {
    const url = `postgres://yp_test@${host}:${pgPort}/postgres`;
    if (sequelize) {
      const db = new Sequelize({ ...sequelizePostgresConfig(url), logging: false, retry: { max: 0 } });
      try { await db.query("SELECT 1"); } finally { await db.close(); }
    } else {
      const client = new pg.Client(postgresConfig(url));
      try { await client.connect(); await client.query("SELECT 1"); } finally { await client.end(); }
    }
  }
  async function ping(host: string, io: boolean) {
    const url = `rediss://${host}:${redisPort}`;
    if (io) {
      const client = new Redis({ ...redisOptions(url), retryStrategy: () => null, lazyConnect: true });
      let connectionError: Error | undefined;
      client.on("error", error => { connectionError ??= error; });
      try { assert.equal(await client.ping(), "PONG"); }
      catch (error) { throw connectionError ?? error; }
      finally { client.disconnect(); }
    } else {
      const opts = redisClientOptions(url);
      const client = createClient({ ...opts, socket: { ...opts.socket, reconnectStrategy: false } });
      client.on("error", () => {});
      try { await client.connect(); assert.equal(await client.ping(), "PONG"); }
      finally { if (client.isOpen) client.destroy(); }
    }
  }
  for (const expired of [false, true]) {
    openssl("x509", "-req", "-in", "server.csr", "-CA", ca, "-CAkey", "ca.key", "-set_serial", expired ? "2" : "1",
      "-days", expired ? "-1" : "1", "-extfile", "extensions", "-out", cert);
    pgCtl("-l", path.join(dir, "pg.log"), "start");
    const redis = spawn("redis-server", ["--port", "0", "--bind", loopback, "--tls-port", String(redisPort),
      "--tls-ca-cert-file", ca, "--tls-cert-file", cert, "--tls-key-file", key, "--tls-auth-clients", "no",
      "--unixsocket", path.join(dir, "cache.sock"), "--unixsocketperm", "700",
      "--save", "", "--dir", dir], { cwd: dir, stdio: "ignore" });
    const stopped = once(redis, "exit");
    try {
      let ready = false;
      for (let i = 0; i < 100 && !ready && redis.exitCode === null; i++) {
        try {
          const socket = net.connect(redisPort, loopback);
          await once(socket, "connect");
          socket.destroy();
          ready = true;
        } catch { await pause(25); }
      }
      assert.ok(ready, "Redis must support TLS");
      const material = { key: readFileSync(key), cert: readFileSync(cert) };
      const context = tls.createSecureContext(material);
      const greeting = (socket: net.Socket, implicit: boolean) => {
        smtpRelay(socket, context, implicit);
        socket.write("220 localhost ESMTP\r\n");
      };
      const starttls = net.createServer(socket => greeting(socket, false)).listen(0, loopback);
      const implicit = tls.createServer(material, socket => greeting(socket, true)).listen(0, loopback);
      await Promise.all([once(starttls, "listening"), once(implicit, "listening")]);
      t.after(() => { starttls.close(); implicit.close(); });
      const mail = (host: string, secure: boolean) => {
        const listener = secure ? implicit : starttls;
        return nodemailer.createTransport({ ...smtpOptions(host, secure ? 465 : 587),
          port: (listener.address() as AddressInfo).port, connectionTimeout: 2000 }).verify();
      };
      for (const [name, check] of Object.entries({
        STARTTLS: (host: string) => mail(host, false), implicitTLS: (host: string) => mail(host, true),
        pg: (host: string) => pgQuery(host, false), Sequelize: (host: string) => pgQuery(host, true),
        redis: (host: string) => ping(host, false), ioredis: (host: string) => ping(host, true),
      })) {
        await t.test(`${name} ${expired ? "expired" : "CA and hostname"}`, async () => {
          const previousPg = process.env.PGSSLROOTCERT, previousRedis = process.env.REDIS_CA_FILE, previousMail = process.env.SMTP_CA_FILE;
          try {
            delete process.env.PGSSLROOTCERT;
            delete process.env.REDIS_CA_FILE;
            delete process.env.SMTP_CA_FILE;
            if (!expired) await assert.rejects(check("localhost"), /certificate|issuer|self.signed/i);
            process.env.PGSSLROOTCERT = ca;
            process.env.REDIS_CA_FILE = ca;
            process.env.SMTP_CA_FILE = ca;
            if (expired) await assert.rejects(check("localhost"), /expired/i);
            else {
              await check("localhost");
              await assert.rejects(check(loopback), /altname|not in|hostname|does not match/i);
            }
          } finally {
            if (previousMail === undefined) delete process.env.SMTP_CA_FILE; else process.env.SMTP_CA_FILE = previousMail;
            if (previousPg === undefined) delete process.env.PGSSLROOTCERT; else process.env.PGSSLROOTCERT = previousPg;
            if (previousRedis === undefined) delete process.env.REDIS_CA_FILE; else process.env.REDIS_CA_FILE = previousRedis;
          }
        });
      }
      if (!expired) await t.test("pg and Sequelize connect to an empty-authority Unix socket URL", async () => {
        const url = `postgres://yp_test@/postgres?host=${encodeURIComponent(dir)}&port=${pgPort}&sslmode=disable&query_timeout=5000`;
        const client = new pg.Client(postgresConfig(url));
        const db = new Sequelize({ ...sequelizePostgresConfig(url), logging: false });
        try {
          await client.connect();
          assert.equal((await client.query("SELECT inet_server_addr() AS addr")).rows[0].addr, null);
          const [row] = await db.query<{ addr: null }>("SELECT inet_server_addr() AS addr", { type: QueryTypes.SELECT });
          assert.equal(row.addr, null);
        } finally { await client.end(); await db.close(); }
      });
      if (!expired) await t.test("both Redis clients connect to an absolute socket path and select its database", async () => {
        const address = path.join(dir, "cache.sock") + "?db=2";
        const io = new Redis(redisOptions(address));
        const client = createClient(redisClientOptions(address));
        try {
          await client.connect();
          await io.set("socket-test", "fixture");
          assert.equal(await client.get("socket-test"), "fixture");
          assert.match(await io.client("info") as string, /\bdb=2\b/);
        } finally { io.disconnect(); if (client.isOpen) await client.quit(); }
      });
      if (!expired) await t.test("an upgraded BullMQ client sees waiting and delayed jobs in database zero", async () => {
        const connection = redisOptions(`rediss://localhost:${redisPort}`, { REDIS_CA_FILE: ca });
        const previous = new Queue("maintenance-rollout", { connection });
        const prior = process.env.REDIS_CA_FILE;
        process.env.REDIS_CA_FILE = ca;
        const migrated = new Queue("maintenance-rollout", { connection: queueRedisOptions(`rediss://localhost:${redisPort}/3`) });
        try {
          const waiting = await previous.add("fixture", {});
          const delayed = await previous.add("fixture", {}, { delay: 300_000 });
          assert.equal(await (await migrated.getJob(waiting.id!))!.getState(), "waiting");
          assert.equal(await (await migrated.getJob(delayed.id!))!.getState(), "delayed");
          assert.equal(redisClientOptions(`rediss://localhost:${redisPort}/3`).database, 3);
        } finally {
          await Promise.all([previous.close(), migrated.close()]);
          if (prior === undefined) delete process.env.REDIS_CA_FILE; else process.env.REDIS_CA_FILE = prior;
        }
      });
      if (!expired) await t.test("recovery survives a queue outage, verifies overlapping worker keys and retries one notification", async () => {
        const url = `postgres://yp_test@localhost:${pgPort}/postgres?sslrootcert=${encodeURIComponent(ca)}`;
        const db = new Sequelize({ ...sequelizePostgresConfig(url), logging: false });
        const settings = { NODE_ENV: "development", YP_DEV_DATABASE_NAME: "postgres", YP_DEV_DATABASE_USERNAME: "yp_test",
          YP_DEV_DATABASE_PORT: String(pgPort), YP_DEV_DATABASE_HOST: dir,
          DATABASE_URL: "postgres://localhost:1/unused", YP_PASSWORD_RECOVERY_ORIGIN: "https://accounts.example",
          YP_PASSWORD_RECOVERY_ISSUANCE_ENABLED: "true", YP_RECOVERY_QUEUE_POOL_ID: "fixture" };
        const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
        Object.assign(process.env, settings);
        const require = createRequire(import.meta.url);
        try {
          await db.query("CREATE TABLE domains (id integer PRIMARY KEY)");
          await db.query("CREATE TABLE groups (id integer PRIMARY KEY)");
          const User = db.define("User", { email: DataTypes.TEXT, reset_password_token: DataTypes.TEXT,
            reset_password_verifier: DataTypes.TEXT, reset_password_expires: DataTypes.DATE,
            status: DataTypes.TEXT, deleted: DataTypes.BOOLEAN }, { tableName: "users", underscored: true });
          await User.sync();
          await db.query("ALTER TABLE users DROP COLUMN reset_password_verifier");
          await db.query("INSERT INTO users(email, reset_password_token, created_at, updated_at) VALUES ('preview@example.test', $1, now(), now())",
            { bind: ["sha256:" + "0".repeat(64)] });
          await db.query("CREATE TABLE yp_password_recovery_outbox (activity_id bigint PRIMARY KEY, expires_at timestamptz NOT NULL)");
          await db.query("INSERT INTO yp_password_recovery_outbox VALUES (-1, now() + interval '1 minute')");
          await runLocalMigrations();
          await runLocalMigrations();
          const preview = await User.findOne({ where: { email: "preview@example.test" } });
          assert.equal(preview?.get("reset_password_token"), null);
          assert.equal(preview?.get("reset_password_verifier"), "sha256:" + "0".repeat(64));
          assert.throws(() => sessionSecrets({}), /SESSION_SECRET/);
          await assert.rejects(checkRecoverySigner(db, ["old"]), /signing keys/);
          await advertiseRecoveryKeys(db, randomUUID(), ["old"]);
          await advertiseRecoveryKeys(db, randomUUID(), ["new", "old"]);
          await assert.rejects(checkRecoverySigner(db, ["new"]), /signing keys/);
          await assert.rejects(checkRecoverySigner(db, ["other"]), /signing keys/);
          await checkRecoverySigner(db, ["old", "new"]);
          await advertiseRecoveryKeys(db, randomUUID(), ["unrelated"], "other-pool");
          await checkRecoverySigner(db, ["old", "new"]);
          await checkRecoverySigner(db, ["unrelated"], "other-pool");
          const user = await User.create({ email: "known@example.test", status: "active", deleted: false });
          await db.query(`CREATE TABLE ac_activities (id serial PRIMARY KEY, user_id int, domain_id int, community_id int,
            type text, status text, deleted boolean, access int, actor jsonb, object jsonb, created_at timestamptz, updated_at timestamptz)`);
          const Activity = require("../src/services/models/ac_activity.cjs")(db, DataTypes);
          const Notification = require("../src/services/models/ac_notification.cjs")(db, DataTypes);
          Notification.belongsTo(User, { foreignKey: "user_id" });
          Notification.belongsToMany(Activity, { as: "AcActivities", through: "notification_activities" });
          await Notification.sync();
          await db.models.notification_activities.sync();
          const schedule = (email: string) => schedulePasswordRecovery(db, email, 1, undefined, "old", Activity.ACCESS_PRIVATE);
          await schedule("absent@example.test");
          await schedule("known@example.test");
          const [[activity]] = await db.query("SELECT id, actor, object, access FROM ac_activities");
          assert.deepEqual(activity.actor, { user: { id: user.get("id") } });
          assert.equal(activity.access, Activity.ACCESS_PRIVATE);
          await user.reload();
          assert.equal(user.get("reset_password_token"), null);
          const row = { id: Number(user.get("id")), reset_password_expires: user.get("reset_password_expires") as Date,
            reset_password_verifier: user.get("reset_password_verifier") as string, reset_password_token: null };
          const token = passwordResetForDelivery(row, activity.object.reference, ["new", "old"]);
          assert.ok(token);
          assert.equal(passwordResetDigest(token), row.reset_password_verifier);
          assert.equal(await User.count({ where: { reset_password_token: row.reset_password_verifier } }), 0);
          assert.throws(() => passwordResetForDelivery(row, activity.object.reference, ["wrong"]), /signing keys/);
          assert.ok(!JSON.stringify(activity).includes(token));
          await assert.rejects(dispatchRecoveryOutbox(db, async () => { throw new Error("fixture queue offline"); }));
          const ids: string[] = [];
          await User.create({ email: "second@example.test", status: "active", deleted: false });
          await schedulePasswordRecovery(db, "second@example.test", 1, undefined, "unrelated", Activity.ACCESS_PRIVATE, "other-pool");
          const [second] = await db.query<{ activity_id: string }>("SELECT activity_id FROM yp_password_recovery_outbox WHERE pool_id = 'other-pool'",
            { type: QueryTypes.SELECT });
          await dispatchRecoveryOutbox(db, async id => ids.push(recoveryJobOptions("recovery-activity-" + id).jobId));
          assert.deepEqual(ids, ["recovery-activity-" + activity.id]);
          assert.equal(await dispatchRecoveryOutbox(db, async () => assert.fail("unexpected duplicate")), 0);
          const other: string[] = [];
          assert.equal(await dispatchRecoveryOutbox(db, async id => other.push(id), "other-pool"), 1);
          assert.deepEqual(other, [second.activity_id]);
          const unclaimed = await db.query("SELECT activity_id FROM yp_password_recovery_outbox", { type: QueryTypes.SELECT });
          assert.deepEqual(unclaimed, [{ activity_id: "-1" }]);
          const instance = await Activity.findByPk(activity.id, { attributes: ["id"] });
          const jobs: string[] = [];
          const enqueue = t.mock.method(require("../src/services/workers/queue.cjs"), "add",
            async (name: string, work: { step: string }, _priority: string, options: { jobId: string }) => {
              assert.equal(name, "password-recovery");
              assert.equal(work.step, "notification");
              jobs.push(options.jobId);
              if (jobs.length === 1) throw new Error("fixture queue offline");
            });
          const notify = () => new Promise<void>((resolve, reject) => Notification.createNotificationFromActivity(
            { id: row.id }, instance, "notification.password.recovery", "priority", 100,
            (error?: Error) => error ? reject(error) : resolve()));
          await assert.rejects(notify(), /queue offline/);
          await Promise.all([notify(), notify()]);
          enqueue.mock.restore();
          assert.equal(new Set(jobs).size, 1);
          assert.equal(await Notification.count(), 1);
          assert.equal(await db.models.notification_activities.count(), 1);
        } finally {
          for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key]; else process.env[key] = value;
          }
          await db.close();
        }
      });
      if (!expired) await t.test("recovery waits for its API and rechecks keys without spending BullMQ retries", async () => {
        const url = `postgres://yp_test@localhost:${pgPort}/postgres?sslrootcert=${encodeURIComponent(ca)}`;
        const db = new Sequelize({ ...sequelizePostgresConfig(url), logging: false });
        const connection = redisOptions(`rediss://localhost:${redisPort}`, { REDIS_CA_FILE: ca });
        const pool = "readiness-pool", instance = randomUUID();
        const queue = new Queue("readiness-test", { connection });
        const events = new QueueEvents(queue.name, { connection });
        let worker: Worker | undefined;
        let keys = ["first"];
        const statuses: boolean[] = [];
        const readKeys = async () => { await checkRecoverySigner(db, keys, pool); return keys; };
        const processJob = recoveryProcessor(readKeys, async (job, ring) => {
          if (!ring.includes(job.data.key)) throw new RecoveryKeyConfigurationError();
        });
        const poll = recoveryReadinessCheck(readKeys, () => worker = new Worker(queue.name, processJob, { connection }),
          ready => statuses.push(ready));
        try {
          await events.waitUntilReady();
          const first = await queue.add("test", { key: "first" });
          await poll();
          assert.equal(worker, undefined);
          assert.equal(await first.getState(), "waiting");
          await advertiseRecoveryKeys(db, instance, keys, pool);
          await poll();
          await first.waitUntilFinished(events, 5000);
          // The API rotates after the periodic check. The claimed job must still keep its retry budget.
          await advertiseRecoveryKeys(db, instance, ["next"], pool);
          const delayed = once(events, "delayed", { signal: AbortSignal.timeout(5000) });
          const next = await queue.add("test", { key: "next" }, { attempts: 1 });
          assert.equal((await delayed)[0].jobId, next.id);
          assert.equal((await queue.getJob(next.id!))!.attemptsMade, 0);
          await poll();
          assert.equal(worker!.isPaused(), true);
          keys = ["next", "first"];
          await poll();
          await next.promote();
          await next.waitUntilFinished(events, 5000);
          assert.deepEqual(statuses, [false, true, false, true]);
        } finally {
          await worker?.close();
          await Promise.all([events.close(), queue.close(), db.close()]);
        }
      });
      if (!expired) await t.test("one of two concurrent password changes succeeds and expired links fail", async () => {
        const url = `postgres://yp_test@localhost:${pgPort}/postgres?sslrootcert=${encodeURIComponent(ca)}`;
        const db = new Sequelize({ ...sequelizePostgresConfig(url), logging: false });
        try {
          const User = db.define("ResetTestUser", { email: DataTypes.STRING, encrypted_password: DataTypes.STRING,
            legacy_passwords_disabled: DataTypes.BOOLEAN, reset_password_token: DataTypes.STRING,
            reset_password_verifier: DataTypes.STRING, reset_password_expires: DataTypes.DATE });
          // The production model hashes with bcrypt. The fixture marks the winner to check the database write.
          Object.assign(User.prototype, { createPasswordHash(password: string) { this.set("encrypted_password", password); } });
          await User.sync();
          const reset = issuePasswordReset(1, "test");
          const user = await User.create({ email: "user@example.test", reset_password_verifier: reset.digest, reset_password_expires: reset.expires });
          const changes = await Promise.all(["first", "second"].map(password => consumePasswordReset(User as Parameters<typeof consumePasswordReset>[0], reset.digest, password)));
          assert.equal(changes.filter(Boolean).length, 1);
          await user.reload();
          assert.equal(user.get("encrypted_password"), changes[0] ? "first" : "second");
          assert.equal(user.get("reset_password_token"), null);
          assert.equal(user.get("reset_password_verifier"), null);
          assert.equal(await consumePasswordReset(User as Parameters<typeof consumePasswordReset>[0], reset.digest, "reuse"), undefined);
          await user.update({ reset_password_verifier: reset.digest, reset_password_expires: new Date(0) });
          assert.equal(await consumePasswordReset(User as Parameters<typeof consumePasswordReset>[0], reset.digest, "expired"), undefined);
        } finally { await db.close(); }
      });
      if (!expired) await t.test("workflow rotation CLI rewrites and verifies stored credentials", async () => {
        const url = `postgres://yp_test@localhost:${pgPort}/postgres?sslrootcert=${encodeURIComponent(ca)}`;
        const db = new Sequelize({ ...sequelizePostgresConfig(url), logging: false });
        const old = randomBytes(32).toString("base64"), current = randomBytes(32).toString("base64");
        const env = { ...process.env, NODE_ENV: "development", DATABASE_URL: "postgres://localhost:1/unused",
          YP_DEV_DATABASE_NAME: "postgres", YP_DEV_DATABASE_USERNAME: "yp_test", YP_DEV_DATABASE_HOST: dir,
          YP_DEV_DATABASE_PORT: String(pgPort), YP_LIVE_WORKFLOW_AUTH_ENCRYPTION_KEY: current,
          YP_LIVE_WORKFLOW_ENCRYPTION_FORMAT: "v1", YP_LIVE_WORKFLOW_PREVIOUS_ENCRYPTION_KEYS: JSON.stringify([old]) };
        const packaged = process.env.YP_TEST_PACKED_API;
        const rotate = () => execFileSync(
          packaged ? "npm" : process.execPath,
          packaged ? ["run", "--silent", "rotate:live-workflow-secrets"] : ["--import", "tsx", "src/liveWorkflows/rotateSecretsCli.ts"],
          { cwd: packaged ?? fileURLToPath(new URL("../", import.meta.url)), env, encoding: "utf8", timeout: 15000 },
        );
        try {
          await db.query("CREATE TABLE IF NOT EXISTS groups (id INTEGER PRIMARY KEY)");
          await db.query("INSERT INTO groups VALUES (1)");
          await migrateLiveWorkflows(db);
          const store = new SequelizeWorkflowStore(db);
          await store.create(workspace(1));
          const aad = "connector:1:binding";
          const snapshot = Array.from({ length: 10_000 }, (_, id) => ({ id }));
          const oldBox = new SecretBox(old);
          await store.transact(1, async tx => {
            for (let i = 0; i < 65; i++) {
              await tx.put("run-connector", `run-${i}:binding`, {
                binding: { id: "binding" }, secret: oldBox.seal("frozen", aad), readSnapshot: i === 64 ? snapshot : [],
              });
            }
          });
          assert.match(rotate(), /Re-encrypted 65/);
          env.YP_LIVE_WORKFLOW_PREVIOUS_ENCRYPTION_KEYS = "[]";
          assert.match(rotate(), /Re-encrypted 0/);
          const row = await store.transact(1, tx => tx.get<{secret: string; readSnapshot: unknown[]}>("run-connector", "run-64:binding"));
          assert.equal(new SecretBox(current).open(row!.secret, aad), "frozen");
          assert.deepEqual(row!.readSnapshot, snapshot);
        } finally { await db.close(); }
      });
    } finally {
      redis.kill("SIGTERM");
      await stopped;
      pgCtl("stop", "-m", "fast");
    }
  }
});

test("Nodemailer aborts when a remote relay declines STARTTLS", async t => {
  const commands: string[] = [];
  const relay = net.createServer(socket => {
    socket.write("220 localhost ESMTP\r\n");
    socket.on("data", data => {
      const command = data.toString().trim().split(" ")[0];
      commands.push(command);
      socket.write(command === "EHLO" ? "250 localhost\r\n" : "502 Unavailable\r\n");
    });
  }).listen(0, loopback);
  t.after(() => relay.close());
  await once(relay, "listening");
  const port = (relay.address() as AddressInfo).port;
  const transport = nodemailer.createTransport({ ...smtpOptions("smtp.example", port, {}), host: loopback,
    auth: { user: "fixture", pass: "fixture" }, connectionTimeout: 2000 });
  await assert.rejects(transport.verify(), /STARTTLS|TLS|502/i);
  assert.deepEqual(commands, ["EHLO", "STARTTLS"]);
});
