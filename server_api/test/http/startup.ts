import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { TestContext } from "node:test";

export function checkStartup(ctx: TestContext) {
  return ctx.test(
    "the actual API restores Redis sessions and scopes communities with identical hostnames",
    async () => {
      const { YP_TEST_DATABASE_NAME: database, YP_TEST_REDIS_URL: redis } =
        process.env;
      assert.ok(database?.endsWith("_test"));
      assert.ok(redis);
      const host = process.env.YP_TEST_DATABASE_HOST ?? "127.0.0.1";
      const port = process.env.YP_TEST_DATABASE_PORT ?? "5432";
      // Policy Synth owns long-lived clients. Isolate the real HTTP server in
      // its own process, without inheriting live service settings or API keys.
      const child = fork(new URL("./startupProcess.ts", import.meta.url), [], {
        execArgv: ["--import", "tsx"],
        timeout: 45000,
        silent: true,
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "test",
          WINSTON_LOG_LEVEL: "none",
          YP_DEV_DATABASE_NAME: database,
          YP_DEV_DATABASE_HOST: host,
          YP_DEV_DATABASE_PORT: port,
          YP_DEV_DATABASE_USERNAME: process.env.YP_TEST_DATABASE_USERNAME,
          YP_DEV_DATABASE_PASSWORD: process.env.YP_TEST_DATABASE_PASSWORD,
          DB_HOST: host,
          DB_PORT: port,
          DB_POOL_MIN: "0",
          REDIS_URL: redis,
          REDIS_AGENT_URL: redis,
          MAIN_WORKER_QUEUE_NAME: "startup-" + randomUUID(),
          SESSION_SECRET: randomUUID(),
          DISABLE_FORCE_HTTPS: "1",
          YOUR_PRIORITIES_LISTEN_HOST: "127.0.0.1",
          SKIP_INDEX_HTML_CACHE: "1",
          AWS_EC2_METADATA_DISABLED: "true",
          S3_BUCKET: "offline-tests",
        },
      });
      child.stdout?.resume();
      child.stderr?.resume();
      let result: unknown;
      child.on("message", (message) => {
        result = message;
      });
      const [code, signal] = await once(child, "exit");
      assert.equal(
        result,
        "passed",
        String(result ?? signal ?? "API exited unexpectedly"),
      );
      assert.equal(code, 0);
    },
  );
}
