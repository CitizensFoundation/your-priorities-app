import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { CodexVersion } from "../vm/codex/codexAppServerDefaults.js";

const runtime = new URL("../../../live-workflow-runtime/", import.meta.url);
const read = (file: string) => readFile(new URL(file, runtime), "utf8");

test("Codex host, image, adapter and protocol use the same release", async () => {
  const versions = JSON.parse(await read("docker/versions.json"));
  assert.equal(versions.codexVersion, CodexVersion);
  for (const dir of ["", "docker/"]) {
    const manifest = JSON.parse(await read(dir + "package.json"));
    const lock = JSON.parse(await read(dir + "package-lock.json"));
    assert.equal(manifest.dependencies["@openai/codex"], CodexVersion);
    assert.equal(lock.packages["node_modules/@openai/codex"].version, CodexVersion);
    const native = lock.packages["node_modules/@openai/codex-linux-x64"];
    assert.equal(native.version, CodexVersion + "-linux-x64");
    assert.ok(native.integrity);
  }
  const dockerfile = await read("docker/Dockerfile");
  for (const [key, value] of Object.entries({
    CODEX_VERSION: CodexVersion,
    CODEX_BINARY_SHA256: versions.codexBinarySha256,
    CODEX_BUNDLED_BWRAP_SHA256: versions.codexBundledBwrapSha256,
    IMAGE_VERSION: versions.imageVersion,
  })) {
    assert.ok(dockerfile.split("\n").includes(`ARG ${key}=${value}`), key);
  }
  const index = new URL(
    `../vm/codex/generated/codex-app-server-${CodexVersion}.selected.schema.json`,
    import.meta.url,
  );
  const schema = JSON.parse(await readFile(index, "utf8"));
  assert.equal(schema.generatedFrom, `@openai/codex@${CodexVersion}`);
  assert.equal(schema.transport, "stdio://");
});
