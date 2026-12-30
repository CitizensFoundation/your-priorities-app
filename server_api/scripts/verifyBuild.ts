import { existsSync, globSync } from "node:fs";
import { join } from "node:path";

// tsc leaves output from deleted and renamed sources in place. Fail packaging
// before a stale router, old one-off command or test can enter the tarball.
export function verifyBuild(root: string) {
  const sources = globSync("**/*.{ts,cts}", {
    cwd: join(root, "src"),
    exclude: ["**/old/**", "**/tests/**", "**/*.d.ts", "**/*.d.cts"],
  });
  const expected = new Set(sources.map((file) => file.replace(/ts$/, "js")));
  const output = join(root, "ts-out");
  const emitted = new Set(
    globSync("**/*.{js,cjs,mjs}", {
      cwd: output,
      exclude: ["config/**"],
    }),
  );
  const stale = [...emitted].filter((file) => !expected.has(file));
  const missing = [...expected].filter((file) => !emitted.has(file));
  for (const asset of [
    "server.js",
    "models/index.cjs",
    "services/workers/main.js",
    "services/locales/en/translation.json",
    "views/index.pug",
  ]) {
    if (!existsSync(join(output, asset))) missing.push(asset);
  }
  if (stale.length || missing.length) {
    throw new Error(
      [
        "Build in a clean ts-out directory before packaging.",
        ...stale.map((file) => "Unexpected output " + file),
        ...new Set(missing.map((file) => "Missing output " + file)),
      ].join("\n"),
    );
  }
}

if (import.meta.main) verifyBuild(process.cwd());
