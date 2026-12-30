import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { rollup, type OutputChunk } from "rollup";
import { createClientConfig } from "../../rollup.config.js";

// Build from current TypeScript. Never overwrite the deployment tree or copy
// the test build to the server. The SDK and application share this config.
const root = "test-results/production";
const dir = root + "/public";
const budget = 350_000;
const { output, ...options } = createClientConfig({ dir, modules: root + "/modules", includeLegacy: false });
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const bundle = await rollup(options);
try {
  const result = await bundle.write(output);
  const html = readFileSync(dir + "/index.html", "utf8");
  const worker = readFileSync(dir + "/sw.js", "utf8");
  const chunks = result.output.filter((file): file is OutputChunk => file.type === "chunk");
  const files = new Map(chunks.map(file => [file.fileName, file]));
  const entries = chunks.filter(file => file.isEntry && html.includes("/" + file.fileName));
  assert.ok(entries.length, "Missing HTML entry script");
  assert.ok(html.includes("/sw.js"), "Missing service worker registration");
  assert.ok(!worker.includes("__PUBLIC_") && !worker.includes("__ASSET_VERSION__"));
  assert.ok(worker.includes(JSON.stringify(readFileSync("offline.html", "utf8"))));
  const stylesheet = html.match(/\/fonts\/\w+\.css/)?.[0];
  assert.ok(stylesheet && worker.includes(stylesheet), "Default fonts need a versioned stylesheet");
  const css = readFileSync(dir + stylesheet, "utf8");
  assert.ok(!css.includes("node_modules") && css.includes("Material Symbols Outlined"));
  for (const [asset] of css.matchAll(/\/fonts\/\w+\.woff2/g)) {
    assert.ok(worker.includes(asset) && readFileSync(dir + asset).byteLength > 0);
  }
  for (const chunk of chunks) {
    assert.ok(worker.includes("/" + chunk.fileName), "Public asset list missed " + chunk.fileName);
  }

  const sizes = new Map<string, number>();
  function include(file: OutputChunk) {
    if (sizes.has(file.fileName)) return;
    sizes.set(file.fileName, gzipSync(file.code, { level: 9 }).byteLength);
    for (const name of file.imports) {
      const dependency = files.get(name);
      assert.ok(dependency, "Unresolved static import " + name);
      include(dependency);
    }
  }
  for (const entry of entries) include(entry);
  const gzipBytes = [...sizes.values()].reduce((total, bytes) => total + bytes, 0);
  const report = {
    gzipBytes, budget, initial: Object.fromEntries(sizes),
    chunks: chunks.map(file => ({
      name: file.fileName, imports: file.imports, dynamicImports: file.dynamicImports,
      modules: Object.keys(file.modules).map(name => name.replace(process.cwd() + "/", "")),
    })),
  };
  writeFileSync(root + "/size.json", JSON.stringify(report, null, 2) + "\n");
  console.log(`Initial JS: ${gzipBytes.toLocaleString("en")} gzip bytes (${sizes.size} of ${chunks.length} chunks). Budget: ${budget}.`);
  if (process.argv.includes("--check-size")) {
    assert.ok(gzipBytes <= budget, `Initial JavaScript is ${gzipBytes - budget} gzip bytes over budget`);
  }
} finally {
  await bundle.close();
}
