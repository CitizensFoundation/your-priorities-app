import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// An API checkout must be able to serve the analyzer on its first build.
// Subsequent server-only builds reuse the same static assets. Prepack and
// the browser suite explicitly rebuild even when a previous bundle exists.
async function fingerprint(inputs: string[]) {
  const hash = createHash("sha256");
  for (const file of inputs.sort()) {
    const bytes = await readFile(file);
    hash.update(JSON.stringify([file, bytes.length])).update(bytes);
  }
  return hash.digest("hex");
}

async function filesIn(directory: string) {
  const files = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  });
  return files
    .filter((file) => file.isFile())
    .map((file) => join(file.parentPath, file.name));
}

const sources = await fingerprint([
  "../../../package-lock.json",
  "bundle.ts",
  "index.html",
  "tsconfig.json",
  "vite.config.ts",
  ...(await filesIn("src")),
  ...(await filesIn("public")),
]);
const stamp = "build/.fingerprint";
async function bundleStamp() {
  return (
    sources +
    ":" +
    (await fingerprint([
      "build/index.html",
      ...(await filesIn("build/assets")),
    ]))
  );
}

async function upToDate() {
  try {
    return (await readFile(stamp, "utf8")) === (await bundleStamp());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

if (!process.argv.includes("--if-needed") || !(await upToDate())) {
  const { build } = await import("vite");
  await build();
  await writeFile(stamp, await bundleStamp());
}
