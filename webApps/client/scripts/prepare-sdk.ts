// Run after tsc and before npm pack. The browser needs the model enums
// and shared declarations. The agent processes run on the server.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const upstream = dirname(fileURLToPath(import.meta.resolve("@policysynth/agents/aiModelTypes.js")));
const output = join(process.cwd(), "ts-out");
const contracts = join(output, "policySynth", "contracts");
const models = join(contracts, "aiModelTypes.js");
const upstreamModel = "@policysynth/agents/aiModelTypes.js";
const ambient = ["agents", "connectors", "streamingLlms", "validation"];

mkdirSync(contracts, { recursive: true });
copyFileSync(join(upstream, "LICENSE"), join(contracts, "LICENSE"));

for (const name of ["aiModelTypes", "agentCategories", "connectorTypes"]) {
  for (const extension of [".js", ".d.ts"]) {
    const file = name + extension;
    const source = readFileSync(join(upstream, file), "utf8");
    // The package does not ship the TypeScript sources in these maps.
    writeFileSync(join(contracts, file), source.replace(/\/\/# sourceMappingURL=.*$/m, ""));
  }
}

for (const name of ambient) {
  const file = name + ".d.ts";
  let declarations = readFileSync(join(upstream, file), "utf8");
  if (name === "agents") {
    // The browser receives serialized attributes. Do not advertise Sequelize
    // instance methods or pull the ORM's declarations into the SDK.
    const model = 'import("./dbModels/agentClass.js").PsAgentClass[]';
    if (!declarations.includes(model)) throw new Error("Review the Policy Synth registry contract");
    declarations = declarations.replace(model, "PsAgentClassAttributes[]");
  }
  for (const [, specifier] of declarations.matchAll(/import\(["']([^"']+)["']\)/g)) {
    if (!["./agentCategories.js", "./aiModelTypes.js", "./connectorTypes.js",
      "openai/resources/decisions"].includes(specifier)) {
      throw new Error("Review the new Policy Synth declaration dependency " + specifier);
    }
  }
  writeFileSync(join(contracts, file), declarations);
}
writeFileSync(join(contracts, "globals.d.ts"),
  ambient.map(name => `/// <reference path="./${name}.d.ts"/>\n`).join(""));

// Leave the application and its source maps alone. Only rewrite bare module
// specifiers in emitted SDK JavaScript and declarations, never input sources.
for (const file of readdirSync(output, { recursive: true, encoding: "utf8" })) {
  if (!file.endsWith(".js") && !file.endsWith(".d.ts")) continue;
  const path = join(output, file);
  const source = readFileSync(path, "utf8");
  if (!source.includes("@policysynth/agents")) continue;
  let target = relative(dirname(path), models).split(sep).join("/");
  if (!target.startsWith(".")) target = "./" + target;
  const rewritten = source
    .replaceAll(`"${upstreamModel}"`, `"${target}"`)
    .replaceAll(`'${upstreamModel}'`, `'${target}'`);
  if (rewritten.includes("@policysynth/agents")) {
    throw new Error("Review the Policy Synth import in " + file);
  }
  writeFileSync(path, rewritten);
}
