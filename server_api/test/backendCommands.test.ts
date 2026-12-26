import "../src/tests/offline.js";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";

test("maintenance commands import without running a job or initializing the database and queue", async () => {
  const paths = readFileSync(
    new URL("./fixtures/backend/maintenance.txt", import.meta.url),
    "utf8",
  )
    .trim()
    .split("\n");
  const require = createRequire(import.meta.url);
  const database = require.resolve("../src/models/index.cjs");
  const queue = require.resolve("../src/services/workers/queue.cjs");
  for (const name of paths) {
    const target = new URL("../src/" + name, import.meta.url);
    assert.match(
      readFileSync(target, "utf8"),
      /if \(import\.meta\.main\)/,
      name,
    );
    const commands = await import(target.href);
    assert.ok(
      Object.values(commands).some((v) => typeof v === "function"),
      name,
    );
    assert.equal(
      require.cache[database],
      undefined,
      "Database loaded by " + name,
    );
    assert.equal(require.cache[queue], undefined, "Queue loaded by " + name);
  }
});

test("queue and database diagnostics cannot prefix machine-readable output", async () => {
  const { default: log, logger } = await import("../src/utils/loggerTs.js");
  const { default: compatibilityLogger } =
    await import("../src/utils/logger.cjs");
  assert.equal(log, logger);
  assert.equal(log, compatibilityLogger);
  assert.equal(log, createRequire(import.meta.url)("../src/utils/logger.cjs"));
});
