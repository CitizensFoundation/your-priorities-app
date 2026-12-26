import "../src/tests/offline.js";
import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";

const inventory = readFileSync(
  new URL("./fixtures/backend/maintenance.txt", import.meta.url),
  "utf8",
)
  .trim()
  .split("\n");

test("every standalone maintenance command has one inventory entry and one reference link", () => {
  const src = new URL("../src/", import.meta.url);
  const files = globSync("{scripts,services/scripts,services/engine}/**/*.ts", {
    cwd: src,
    exclude: ["**/old/**", "**/tests/**", "**/*.d.ts"],
  })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) =>
      readFileSync(new URL(file, src), "utf8").includes("import.meta.main"),
    );
  const guide = readFileSync(
    new URL("../MAINTENANCE.md", import.meta.url),
    "utf8",
  );
  const links = Array.from(
    guide.matchAll(/\]\(src\/([^)]+\.ts)\)/g),
    ([, file]) => file,
  );
  const expected = inventory.toSorted();
  assert.deepEqual(files.sort(), expected);
  assert.deepEqual(links.sort(), expected);
});

test("maintenance commands import without running a job or initializing the database and queue", async () => {
  const require = createRequire(import.meta.url);
  const database = require.resolve("../src/models/index.cjs");
  const queue = require.resolve("../src/services/workers/queue.cjs");
  for (const name of inventory) {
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
