import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import resolve from "@rollup/plugin-node-resolve";
import { rollup } from "rollup";
import * as tar from "tar";

const root = path.resolve(import.meta.dirname, "../..");
const compiler = path.join(root, "node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc");

test("a clean SDK archive provides working ESM imports, global types and local assets", async () => {
  // Keep npm pack, generated declarations and the consumer away from any
  // existing ts-out/. The prepack checks run separately as part of verify.
  const temp = mkdtempSync(path.join(tmpdir(), "yrpri-consumer-"));
  const source = path.join(temp, "source");
  const stage = path.join(source, "webApps/client");
  const consumer = path.join(temp, "consumer");
  const sdk = path.join(consumer, "node_modules/@yrpri/webapp");
  try {
    mkdirSync(path.join(stage, "src"), { recursive: true });
    mkdirSync(sdk, { recursive: true });
    const contract = "server_api/workflow-packages/skills-first/source/memoryTypes.d.ts";
    mkdirSync(path.dirname(path.join(source, contract)), { recursive: true });
    cpSync(path.resolve(root, "../..", contract), path.join(source, contract));
    symlinkSync(path.join(root, "node_modules"), path.join(temp, "node_modules"), "junction");
    for (const name of ["package.json", "repack.js", "locales", "vendor"]) {
      cpSync(path.join(root, name), path.join(stage, name), { recursive: true });
    }
    const types = readdirSync(path.join(root, "src")).filter(name => name.endsWith(".d.ts"));
    types.push("analytics-and-promotion/types.d.ts", "analytics-and-promotion/pl-components/types.d.ts");
    for (const file of types) {
      const to = path.join(stage, "src", file);
      mkdirSync(path.dirname(to), { recursive: true });
      cpSync(path.join(root, "src", file), to);
    }
    execFileSync(compiler, ["--outDir", path.join(stage, "ts-out")], { cwd: root, stdio: "inherit" });
    execFileSync(process.execPath, ["--experimental-strip-types", path.join(root, "scripts/prepare-sdk.ts")],
      { cwd: stage, stdio: "inherit" });
    execFileSync("npm", ["pack", "--offline", "--ignore-scripts", "--silent"], { cwd: stage });
    const result = execFileSync(process.execPath, ["repack.js"], {
      cwd: stage, encoding: "utf8", env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp },
    });
    const file = result.match(/^New tarball: (.+)$/m)?.[1];
    assert.ok(file, "Missing SDK archive");
    await tar.x({ file, cwd: sdk, strip: 1, strict: true });

    for (const entry of [...types, "globals.d.ts", "skillsFirstMemory.d.ts", "yp-post/yp-post-actions.js", "yp-post/yp-post-actions.d.ts",
      "policySynth/contracts/LICENSE", "policySynth/contracts/aiModelTypes.d.ts", "policySynth/contracts/globals.d.ts",
      "live-workflows/yp-live-workflow.js", "locales/en/translation.json", "vendor/deepmerge/lib/index.cjs"]) {
      assert.ok(existsSync(path.join(sdk, entry)), `Missing SDK file ${entry}`);
    }
    for (const entry of ["src", "ts-out", "common/test", "yp-post/test"]) {
      assert.ok(!existsSync(path.join(sdk, entry)), `Unexpected SDK folder ${entry}`);
    }

    const manifest = JSON.parse(readFileSync(path.join(sdk, "package.json"), "utf8"));
    assert.equal(manifest.dependencies["@policysynth/agents"], undefined);
    const modelPath = "policySynth/contracts/aiModelTypes.js";
    const models = await import(pathToFileURL(path.join(sdk, modelPath)).href);
    const upstream = await import("@policysynth/agents/aiModelTypes.js");
    for (const key of ["PsAiModelType", "PsAiModelSize", "PsAiModelProvider"] as const) {
      assert.deepEqual(models[key], upstream[key]);
    }
    for (const name of readdirSync(sdk, { recursive: true, encoding: "utf8" })) {
      if (!name.endsWith(".js") && !name.endsWith(".d.ts")) continue;
      assert.doesNotMatch(readFileSync(path.join(sdk, name), "utf8"), /@policysynth\/agents|\.\/dbModels\//, name);
    }

    writeFileSync(path.join(consumer, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, skipLibCheck: true, types: [],
        target: "ES2022", module: "esnext", moduleResolution: "bundler" },
      files: ["example.ts", "./node_modules/@yrpri/webapp/globals.d.ts"],
    }));
    writeFileSync(path.join(consumer, "example.ts"), `
      import { YpPostActions } from "@yrpri/webapp/yp-post/yp-post-actions.js";
      import { YpLiveWorkflow } from "@yrpri/webapp/live-workflows/yp-live-workflow.js";
      import { YpCampaignManager } from "@yrpri/webapp/analytics-and-promotion/yp-promotion/yp-campaign-manager.js";
      import { PsAiModelSelector } from "@yrpri/webapp/policySynth/ps-ai-model-selector.js";
      import { PsAiModelSize } from "@yrpri/webapp/policySynth/contracts/aiModelTypes.js";
      const selector = new PsAiModelSelector();
      selector.requestedAiModelSizes = [PsAiModelSize.Medium];
      // @ts-expect-error the selector must keep the enum type
      selector.requestedAiModelSizes = ["unknown"];
      declare const registry: PsAgentRegistryConfiguration;
      const agentId: number = registry.supportedAgents[0].id;
      // @ts-expect-error registry entries are typed attributes, not any
      const wrongAgent: string = registry.supportedAgents[0].id;
      declare const memory: YpSkillsFirstMemory;
      const job: YpSkillsFirstJobDescription = memory.jobDescriptions[0];
      const uniqueId: string = job.uniqueId;
      // @ts-expect-error a missing external declaration would make this any
      const wrongId: number = memory.jobDescriptions[0].uniqueId;
      declare const campaign: YpCampaignData;
      declare const filters: PlausibleQueryFilters;
      new YpCampaignManager().getTrackingUrl(campaign, filters.utm_medium ?? "email");
      // @ts-expect-error campaign configuration must be typed in the published SDK
      const wrongMedium: number = campaign.configuration.mediums[0].utm_medium;
      declare const post: YpPostData;
      new YpPostActions().post = post;
      new YpLiveWorkflow().groupId = post.group_id;
      const status: YpWorkflowStatus = "running";
      // @ts-expect-error invalid workflow state
      const wrong: YpWorkflowStatus = "unknown";
    `);
    execFileSync(compiler, ["--project", consumer], { cwd: consumer, stdio: "inherit" });
    const example = path.join(consumer, "index.js");
    writeFileSync(example, `
      export { YpLiveWorkflow } from "@yrpri/webapp/live-workflows/yp-live-workflow.js";
      export { PsAiModelSelector } from "@yrpri/webapp/policySynth/ps-ai-model-selector.js";
      export { YpPostHeader } from "@yrpri/webapp/yp-post/yp-post-header.js";
      export { YpSurveyGroup } from "@yrpri/webapp/yp-survey/yp-survey-group.js";
      export { YpShareDialog } from "@yrpri/webapp/common/yp-share-dialog.js";
    `);
    const bundle = await rollup({
      input: example,
      plugins: [resolve({ browser: true })],
      onwarn(warning) {
        if (!["THIS_IS_UNDEFINED", "CIRCULAR_DEPENDENCY"].includes(warning.code!)) throw new Error(warning.message);
      },
    });
    try {
      const { output } = await bundle.generate({ format: "es" });
      const chunks = output.filter(chunk => chunk.type === "chunk");
      assert.ok(chunks.some(chunk => chunk.exports.includes("YpLiveWorkflow")));
      const modules = chunks.flatMap(chunk => Object.keys(chunk.modules).map(file => file.split(path.sep).join("/")));
      assert.ok(modules.some(file => file.endsWith("/" + modelPath)));
      assert.ok(!modules.some(file => file.includes("/node_modules/@policysynth/agents/")));
    } finally {
      await bundle.close();
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
