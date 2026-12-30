import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { create, extract } from "tar";
import { publishArgs } from "../scripts/publish.js";
import { repack } from "../scripts/repack.js";
import { verifyBuild } from "../scripts/verifyBuild.js";
import { pruneDeclarations } from "../src/deleteUnwantedDeclerations.js";

async function fixture(ctx: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "yp-package-test-"));
  ctx.after(() => rm(root, { recursive: true, force: true }));
  async function file(name: string, value = name) {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, value);
  }
  return { root, file };
}

test("check the current TypeScript output and reject stale CJS and historical repairs", async (ctx) => {
  const { root, file } = await fixture(ctx);
  for (const f of [
    "server.ts",
    "services/workers/main.ts",
    "models/index.cts",
  ]) {
    await file("src/" + f);
    await file("ts-out/" + f.replace(/ts$/, "js"));
  }
  for (const f of [
    "src/old/example.ts",
    "src/tests/example.ts",
    "src/scripts/repair.js",
    "src/server.d.ts",
    "ts-out/services/locales/en/translation.json",
    "ts-out/views/index.pug",
    "ts-out/config/config.cjs",
  ])
    await file(f);
  verifyBuild(root);
  await file("ts-out/services/workers/main.cjs");
  await file("ts-out/scripts/repair.js");
  await file("src/scripts/command.ts");
  assert.throws(
    () => verifyBuild(root),
    (error) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /main\.cjs/);
      assert.match(error.message, /repair\.js/);
      assert.match(error.message, /command\.js/);
      return true;
    },
  );
});

test("repack keeps shared declarations and workflow assets next to the compiled API", async (ctx) => {
  const { root, file } = await fixture(ctx);
  const manifest = JSON.stringify({ name: "@yrpri/api", version: "9.0.0" });
  await file("package.json", manifest);
  await file("package/package.json", manifest);
  const paths = [
    "src/server.d.ts",
    "live-workflow-runtime/build/vm/cli.js",
    "ts-out/src/types.d.ts",
    "ts-out/app.js",
    "ts-out/models/index.cjs",
  ];
  for (const path of paths) await file("package/" + path, path);
  await create(
    { gzip: true, cwd: root, file: join(root, "yrpri-api-9.0.0.tgz") },
    ["package"],
  );
  const compiled = await repack(root);
  const target = join(root, "extracted");
  await mkdir(target);
  await extract({ file: compiled, cwd: target });
  assert.ok(!existsSync(join(target, "package/ts-out")));
  for (const path of paths) {
    const actual = join(target, "package", path.replace(/^ts-out\//, ""));
    assert.equal(await readFile(actual, "utf8"), path);
  }
});

test("build release arguments without invoking npm or interpolating shell input", () => {
  const archive = "with spaces/a package.tgz";
  const registry = "https://registry.npmjs.org/";
  assert.deepEqual(publishArgs(archive, "http://localhost:4873"), [
    "publish",
    archive,
    "--registry",
    "http://localhost:4873",
  ]);
  assert.throws(() => publishArgs(archive, registry));
  assert.deepEqual(publishArgs(archive, registry, "123456"), [
    "publish",
    archive,
    "--registry",
    registry,
    "--access",
    "public",
    "--otp=123456",
  ]);
});

test("optional declaration pruning keeps public declarations and never follows links", async (ctx) => {
  const { root, file } = await fixture(ctx);
  for (const name of [
    "app.d.ts",
    "utils/loggerTs.d.ts",
    "internal.d.cts",
    "internal.cjs.map",
    "nested/internal.d.ts",
    "internal.cjs",
  ])
    await file("ts-out/" + name);
  await file("outside/file.d.ts");
  await symlink(join(root, "outside"), join(root, "ts-out/link"), "dir");
  assert.deepEqual(pruneDeclarations(join(root, "ts-out")).sort(), [
    "internal.cjs.map",
    "internal.d.cts",
    join("nested", "internal.d.ts"),
  ]);
  assert.ok(existsSync(join(root, "outside/file.d.ts")));
});
