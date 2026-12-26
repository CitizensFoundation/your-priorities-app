import fs from "node:fs";
import path from "node:path";
import * as tar from "tar";
import os from "node:os";

// npm packs the compiler output under ts-out/. Keep the direct import paths
// used by SDK consumers, including the shared types normally loaded from src/.
const root = import.meta.dirname;
const { name, version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const filename = `${name.replace("/", "-").replace("@", "")}-${version}.tgz`;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "yrpri-sdk-"));
const output = path.join(temp, filename);
const packageDir = path.join(temp, "package");

try {
  await tar.x({ file: path.join(root, filename), cwd: temp, strict: true });
  const compiled = path.join(packageDir, "ts-out");
  for (const name of fs.readdirSync(compiled)) {
    const destination = path.join(packageDir, name);
    if (fs.existsSync(destination)) throw new Error(`Duplicate SDK entry: ${name}`);
    fs.renameSync(path.join(compiled, name), destination);
  }
  fs.rmdirSync(compiled);

  // tsc emits declarations for .ts, but never copies ambient input .d.ts
  // files. Merge those into the same folders without overwriting output.
  const source = path.join(packageDir, "src");
  const types = fs.readdirSync(source, { recursive: true }).filter(name => name.endsWith(".d.ts")).sort();
  for (const name of types) {
    const destination = path.join(packageDir, name);
    if (fs.existsSync(destination)) throw new Error(`Duplicate SDK declaration: ${name}`);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.renameSync(path.join(source, name), destination);
  }
  fs.rmSync(source, { recursive: true, force: true });
  // Skills First has one canonical declaration in the repository. A consumer
  // only installs the SDK, so resolve these aliases inside the archive.
  const aliases = path.join(packageDir, "skillsFirst.d.ts");
  const contract = "server_api/workflow-packages/skills-first/source/memoryTypes";
  const sourceAliases = fs.readFileSync(aliases, "utf8");
  const localAliases = sourceAliases.replaceAll(`"../../../${contract}.js"`, '"./skillsFirstMemory.js"');
  if (sourceAliases === localAliases || localAliases.includes("server_api/")) {
    throw new Error("Unexpected external reference in Skills First declarations");
  }
  fs.copyFileSync(path.resolve(root, "../..", contract + ".d.ts"),
    path.join(packageDir, "skillsFirstMemory.d.ts"), fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(aliases, localAliases);

  const references = types.map(name => `/// <reference path="./${name.split(path.sep).join("/")}"/>`);
  const contracts = "policySynth/contracts/globals.d.ts";
  if (!fs.existsSync(path.join(packageDir, contracts))) throw new Error("Missing SDK model declarations");
  references.push(`/// <reference path="./${contracts}"/>`);
  fs.writeFileSync(path.join(packageDir, "globals.d.ts"), references.join("\n") + "\n", { flag: "wx" });
  await tar.c({ gzip: true, file: output, cwd: temp, strict: true, portable: true }, ["package"]);
  fs.rmSync(packageDir, { recursive: true, force: true });
  // publish.js reads this path after a successful repack.
  console.log(`New tarball: ${output}`);
} catch (error) {
  fs.rmSync(temp, { recursive: true, force: true });
  throw error;
}
