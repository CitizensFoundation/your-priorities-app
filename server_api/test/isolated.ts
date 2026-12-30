import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { createClient } from "@redis/client";

const run = promisify(execFile);
const host = "127.0.0.1";
const user = "yp_runner";
const database = "yp_backend_test";

async function freePort() {
  const server = createServer();
  server.listen(0, host);
  await once(server, "listening");
  const address = server.address();
  server.close();
  await once(server, "close");
  if (!address || typeof address === "string")
    throw new Error("Missing Redis port");
  return address.port;
}

function alive(child: ChildProcess) {
  return child.exitCode === null && child.signalCode === null;
}

async function stop(child: ChildProcess) {
  if (!alive(child)) return;
  const exited = once(child, "exit");
  child.kill("SIGINT");
  const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
  try {
    await exited;
  } finally {
    clearTimeout(timer);
  }
}

async function ready(
  service: ChildProcess,
  probe: () => Promise<unknown>,
  signal: AbortSignal,
) {
  const deadline = Date.now() + 15_000;
  while (alive(service)) {
    signal.throwIfAborted();
    try {
      await probe();
      return;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(75);
    }
  }
  throw new Error(service.spawnfile + " exited during startup");
}

async function isolatedTests() {
  // Every child gets a fresh environment. Never inherit database URLs, API
  // credentials, command-line Node hooks or the developer's home directory.
  const directory = await mkdtemp(join(tmpdir(), "yp-api-"));
  const env = {
    PATH: process.env.PATH,
    HOME: directory,
    LANG: "C",
    TMPDIR: directory,
  };
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  const services: ChildProcess[] = [];
  const start = async (file: string, args: string[]) => {
    signal.throwIfAborted();
    const service = spawn(file, args, {
      cwd: directory,
      env,
      stdio: ["ignore", "ignore", "inherit"],
    });
    await once(service, "spawn");
    services.push(service);
    return service;
  };
  try {
    const bin = (
      await run("pg_config", ["--bindir"], { env, signal })
    ).stdout.trim();
    const data = join(directory, "pg");
    const pg = ["-h", directory, "-p", "5432", "-U", user];
    await run(
      join(bin, "initdb"),
      [
        "-D",
        data,
        "-U",
        user,
        "--no-sync",
        "--encoding=UTF8",
        "--locale=C",
        "--auth-local=trust",
        "--auth-host=reject",
      ],
      { env, signal },
    );
    // Only the private directory's Unix socket accepts PostgreSQL connections.
    const postgres = await start(join(bin, "postgres"), [
      "-D",
      data,
      "-F",
      "-k",
      directory,
      "-h",
      "",
      "-p",
      "5432",
      "-c",
      "log_min_messages=fatal",
    ]);
    await ready(
      postgres,
      () =>
        run(join(bin, "pg_isready"), [...pg, "-d", "postgres", "-t", "1"], {
          env,
          signal,
        }),
      signal,
    );
    await run(join(bin, "createdb"), [...pg, database], { env, signal });

    const port = await freePort();
    const password = randomUUID();
    const config = join(directory, "redis.conf");
    await writeFile(
      config,
      [
        "bind " + host,
        "port " + port,
        "requirepass " + password,
        'save ""',
        "appendonly no",
        "",
      ].join("\n"),
      { mode: 0o600 },
    );
    const redis = await start("redis-server", [config]);
    const url = `redis://:${password}@${host}:${port}`;
    await ready(
      redis,
      async () => {
        const client = createClient({
          url,
          socket: { reconnectStrategy: false, connectTimeout: 1000 },
        });
        client.on("error", () => {});
        try {
          await client.connect();
          await client.ping();
        } finally {
          if (client.isOpen) client.destroy();
        }
      },
      signal,
    );

    const suite = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "--test",
        "--test-reporter=spec",
        "test/backend.integration.ts",
      ],
      {
        env: {
          ...env,
          NODE_ENV: "test",
          DB_POOL_MIN: "0",
          WINSTON_LOG_LEVEL: "none",
          SKIP_INDEX_HTML_CACHE: "1",
          S3_BUCKET: "offline-tests",
          AWS_EC2_METADATA_DISABLED: "true",
          SESSION_SECRET: randomUUID(),
          DB_HOST: directory,
          YP_TEST_DATABASE_NAME: database,
          YP_TEST_DATABASE_HOST: directory,
          YP_TEST_DATABASE_PORT: "5432",
          YP_TEST_DATABASE_USERNAME: user,
          YP_TEST_REDIS_URL: url,
        },
        stdio: "inherit",
        timeout: 180_000,
        signal,
      },
    );
    const [code] = await once(suite, "exit");
    if (code !== 0 || services.some((child) => !alive(child)))
      process.exitCode = 1;
  } finally {
    await Promise.all(services.map(stop));
    await rm(directory, { recursive: true, force: true });
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
  }
}

if (import.meta.main) await isolatedTests();
