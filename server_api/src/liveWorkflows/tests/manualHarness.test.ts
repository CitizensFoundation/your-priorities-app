import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { checkOpenAiModelAccess } from "./manual/modelAccess.js";
import {
  fixturePath,
  importManualKey,
  importManualFirecrawlKey,
  manualFirecrawlKeyName,
  manualKeyName,
  manualConfigSchema,
  resolveManualConfig,
  readManualConfig,
  requireLiveOptIn,
  redactManualText,
} from "./manual/environment.js";
import {
  allAnalysisNames,
  verifyDownload,
  verifySkillsFirstOutput,
  type ManualJob,
} from "./manual/verification.js";
import { skillsFirstPackage } from "../packages.js";
import { resolveAuthEnvironment } from "../vm/codex/codexAuth.js";
import { builtinProcessingModels } from "../modelCatalog.js";

test("manual model preflight detects inaccessible models and distinguishes restricted catalog reads", async () => {
  const seen: string[] = [];
  const result = await checkOpenAiModelAccess("fixture", ["listed", "alias", "missing", "missing"], async (url, init) => {
    const path = new URL(String(url)).pathname;
    assert.equal(init?.method ?? "GET", "GET");
    seen.push(path);
    if (path === "/v1/models") return Response.json({ data: [{ id: "listed" }] });
    if (path.endsWith("/alias")) return Response.json({ id: "alias" });
    return new Response(null, { status: 404 });
  });
  assert.deepEqual(seen, ["/v1/models", "/v1/models/alias", "/v1/models/missing"]);
  assert.deepEqual(result.missing, ["missing"]);
  assert.deepEqual(result.unverified, []);
  const restricted = await checkOpenAiModelAccess("fixture", ["model"], async () => new Response(null, { status: 403 }));
  assert.deepEqual(restricted.missing, []);
  assert.deepEqual(restricted.unverified, ["model"]);
  const invalid = await checkOpenAiModelAccess("fixture", ["model"], async () => new Response(null, { status: 401 }));
  assert.equal(invalid.invalidKey, true);
});

test("manual credential import allows only the model key, does not evaluate shell syntax, and preserves an explicit key", async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), "yp-manual-env-test-"));
  try {
    const filename = path.join(temp, "test.env");
    await writeFile(
      filename,
      'export OPENAI_API_KEY="fixture-$(never-run-this)"\nDATABASE_URL=do-not-import\nNODE_OPTIONS=do-not-import\nYP_WORKFLOW_MANUAL_LIVE=1\n',
      { mode: 0o600 },
    );
    const env: NodeJS.ProcessEnv = {};
    await importManualKey(filename, env);
    assert.deepEqual(env, {
      [manualKeyName]: "fixture-$(never-run-this)",
    });
    await importManualKey("/missing/test-file", env);
    assert.equal(env[manualKeyName], "fixture-$(never-run-this)");
    env[manualKeyName] = "stale-fixture";
    assert.equal(await importManualKey(filename, env, "file"), "file:OPENAI_API_KEY");
    assert.equal(env[manualKeyName], "fixture-$(never-run-this)");
    await writeFile(
      filename,
      "PS_AGENT_OVERRIDE_OPENAI_API_KEY='alternate-fixture'",
    );
    const alternate: NodeJS.ProcessEnv = {};
    await importManualKey(filename, alternate);
    assert.deepEqual(alternate, { [manualKeyName]: "alternate-fixture" });
    await symlink(filename, path.join(temp, "link"));
    await assert.rejects(
      importManualKey(path.join(temp, "link"), {}),
      /regular file/,
    );
    await writeFile(filename, "DATABASE_URL=private-data");
    await assert.rejects(importManualKey(filename, {}), (error) => {
      assert.ok(error instanceof Error);
      assert.ok(!error.message.includes("private-data"));
      return /OPENAI_API_KEY/.test(error.message);
    });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("manual paid runs require opt-in, a priced catalog model and a small cap", () => {
  assert.throws(() => requireLiveOptIn({}), /both --live/);
  assert.throws(
    () => requireLiveOptIn({ YP_WORKFLOW_MANUAL_LIVE: "true" }),
    /both --live/,
  );
  requireLiveOptIn({ YP_WORKFLOW_MANUAL_LIVE: "1" });
  const config = {
    codexModel: "fixture",
    trialBudgetMicros: 2_000_000,
    processingModel: "gpt-6-luna",
  };
  assert.ok(manualConfigSchema.safeParse(config).success);
  assert.ok(
    !manualConfigSchema.safeParse({
      ...config,
      trialBudgetMicros: 10_000_000,
    }).success,
  );
  assert.ok(
    !manualConfigSchema.safeParse({
      ...config,
      processingModel: {
        inputMicrosPerMillion: 0,
      },
    }).success,
  );
  assert.ok(
    !manualConfigSchema.safeParse({ ...config, codexModel: "SET_MODEL" })
      .success,
  );
  assert.throws(
    () =>
      resolveManualConfig(
        { ...config, processingModel: "unknown-model" },
        builtinProcessingModels(),
      ),
    /backend model catalog/,
  );
  assert.throws(
    () =>
      resolveManualConfig(
        config,
        builtinProcessingModels().map((model) => ({
          ...model,
          inputMicrosPerMillion: 0,
        })),
      ),
    /positive prices/,
  );
  assert.equal(
    redactManualText("error test-key-123 and sk-12345678", {
      [manualKeyName]: "test-key-123",
    }),
    "error [credential redacted] and [credential redacted]",
  );
});

test("Firecrawl import installs only its key and redacts credential material", async () => {
  assert.equal(
    redactManualText("b41129fc-1234-4000-a000-123456789012", {}),
    "b41129fc-1234-4000-a000-123456789012",
  );
  const temp = await mkdtemp(path.join(os.tmpdir(), "yp-firecrawl-import-"));
  try {
    const filename = path.join(temp, "fixture.env");
    await writeFile(
      filename,
      'FIRECRAWL_API_KEY="fc-fixture-$(never-execute)"\nOPENAI_API_KEY=do-not-import\nDATABASE_URL=do-not-import\n',
    );
    const env: NodeJS.ProcessEnv = {};
    await importManualFirecrawlKey(filename, env);
    assert.deepEqual(env, {
      [manualFirecrawlKeyName]: "fc-fixture-$(never-execute)",
    });
    assert.equal(
      redactManualText(`key=${env[manualFirecrawlKeyName]}`, env),
      "key=[credential redacted]",
    );
    await importManualFirecrawlKey("/missing", env);
    await symlink(filename, path.join(temp, "link"));
    await assert.rejects(
      importManualFirecrawlKey(path.join(temp, "link"), {}),
      /regular file/,
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("manual Codex and agent selections default independently and get prices from the backend catalog", async () => {
  const models = builtinProcessingModels();
  const defaults = resolveManualConfig({}, models);
  assert.equal(defaults.codexModel, "gpt-6-luna");
  assert.equal(defaults.codexReasoningEffort, "max");
  assert.equal(defaults.processingReasoningEffort, "max");
  assert.equal(defaults.codexServiceTier, "regular");
  assert.equal(defaults.processingServiceTier, "regular");
  const fast = resolveManualConfig(
    { codexServiceTier: "fast", processingServiceTier: "fast" },
    models,
  );
  assert.equal(fast.processingModel.id, "gpt-6-luna-priority");
  assert.equal(fast.processingModel.apiModel, "gpt-6-luna");
  assert.equal(fast.processingModel.inferenceType, "priority");
  assert.equal(
    fast.processingModel.outputMicrosPerMillion,
    defaults.processingModel.outputMicrosPerMillion * 2,
  );
  assert.equal(
    fast.processingModel.standardPrices!.outputMicrosPerMillion,
    defaults.processingModel.outputMicrosPerMillion,
  );
  assert.equal(fast.codexReasoningEffort, "max");
  assert.equal(fast.processingReasoningEffort, "max");
  const flex = resolveManualConfig({ processingServiceTier: "flex" });
  assert.equal(flex.processingModel.id, "gpt-6-luna-flex");
  assert.equal(flex.processingModel.apiModel, "gpt-6-luna");
  assert.equal(flex.processingModel.inferenceType, "flex");
  assert.equal(
    flex.processingModel.outputMicrosPerMillion,
    defaults.processingModel.outputMicrosPerMillion / 2,
  );
  assert.equal(flex.codexServiceTier, "regular");
  assert.equal(
    resolveManualConfig({ processingModel: "gpt-6-luna-flex" })
      .processingServiceTier,
    "flex",
  );
  assert.throws(() => resolveManualConfig({ codexServiceTier: "flex" }));
  assert.throws(
    () =>
      resolveManualConfig({
        processingServiceTier: "fast",
        comparisonProcessingModel: "gpt-6-luna-priority",
      }),
    /different processing models/,
  );
  assert.equal(
    resolveManualConfig({ codexServiceTier: "fast" }).processingServiceTier,
    "regular",
  );
  assert.throws(() => resolveManualConfig({ codexServiceTier: "faster" }));
  assert.equal(
    resolveManualConfig({ codexReasoningEffort: "high" }, models)
      .processingReasoningEffort,
    "max",
  );
  assert.equal(
    resolveManualConfig({ processingReasoningEffort: "xhigh" }, models)
      .codexReasoningEffort,
    "max",
  );
  assert.throws(() =>
    resolveManualConfig({ processingReasoningEffort: "typo" }, models),
  );
  assert.equal(defaults.processingModel.id, "gpt-6-luna");
  assert.equal(defaults.processingModel.keyEnv, manualKeyName);
  assert.equal(
    defaults.processingModel.priceVersion,
    models.find((model) => model.id === "gpt-6-luna")!.priceVersion,
  );
  assert.equal(
    resolveManualConfig({ codexModel: "another-codex" }, models).processingModel
      .id,
    "gpt-6-luna",
  );
  const differentAgent = resolveManualConfig(
    { processingModel: "gpt-6-sol" },
    models,
  );
  assert.equal(differentAgent.codexModel, "gpt-6-luna");
  assert.equal(differentAgent.processingModel.id, "gpt-6-sol");
  assert.equal(
    differentAgent.processingModel.inputMicrosPerMillion,
    models.find((model) => model.id === "gpt-6-sol")!.inputMicrosPerMillion,
  );
  const config = await readManualConfig(
    new URL("manual/config.example.json", import.meta.url).pathname,
  );
  assert.deepEqual(config, defaults);
});

test("manual auth injection does not enable environment fallback in the product resolver", () => {
  assert.throws(
    () =>
      resolveAuthEnvironment(
        {
          provider: "openai",
          authMode: "env_api_key",
          secretRef: "OPENAI_API_KEY",
        },
        { OPENAI_API_KEY: "fixture" },
      ),
    /environment fallback is disabled/,
  );
});

test("Skills First manual fixture matches the default graph and verifier rejects incomplete or corrupted downloads", async () => {
  const jobs = JSON.parse(await readFile(fixturePath, "utf8")) as ManualJob[];
  assert.equal(jobs.length, 2);
  const seed = await skillsFirstPackage();
  assert.deepEqual(
    seed.graph.nodes
      .filter((node) => node.kind === "agent" && node.enabled)
      .map((node) => node.id),
    ["normalize", "levels", "analyze", "desirable", "rewrite", "export"],
  );
  const output = jobs.map((job) => ({
    ...job,
    originalText: job.text,
    rewrittenText: job.text,
    status: "unknown",
    errors: [],
    analysis: Object.fromEntries(
      allAnalysisNames.map((name) => [
        name,
        { status: "known", findings: {}, evidence: [job.text] },
      ]),
    ),
  }));
  assert.deepEqual(verifySkillsFirstOutput(jobs, output), {
    records: 2,
    unknown: 2,
  });
  assert.throws(
    () => verifySkillsFirstOutput(jobs, output.slice(1)),
    /Every single-level/,
  );
  const invalid = structuredClone(output);
  invalid[0].analysis.degrees.evidence = ["invented quotation"];
  assert.throws(
    () => verifySkillsFirstOutput(jobs, invalid),
    /unsupported quotation/,
  );
  const failed = structuredClone(output);
  (failed[0].errors as string[]).push("Model output failed validation");
  assert.throws(
    () => verifySkillsFirstOutput(jobs, failed),
    /Processing failed/,
  );
  const bytes = Buffer.from(JSON.stringify(output));
  const asset = {
    bytes: bytes.length,
    checksum: createHash("sha256").update(bytes).digest("hex"),
  };
  verifyDownload(asset, bytes);
  assert.throws(
    () => verifyDownload(asset, Buffer.from("corrupt")),
    /size differs/,
  );
  assert.throws(
    () => verifyDownload({ ...asset, checksum: "0".repeat(64) }, bytes),
    /bytes differ/,
  );
});
import { ManualRequestDrain } from "./manual/requestDrain.js";

test("manual cleanup drains complete gateway settlements and rejects new paid work", async () => {
  const drain = new ManualRequestDrain();
  let settle!: () => void;
  let recorded = false;
  const request = drain.wrap(async () => {
    await new Promise<void>((resolve) => {
      settle = resolve;
    });
    recorded = true;
  });
  const pending = request();
  await Promise.resolve();
  const closing = drain.drain();
  await assert.rejects(request(), /draining/);
  assert.equal(recorded, false);
  settle();
  await Promise.all([pending, closing]);
  assert.equal(recorded, true);
  const slow = new ManualRequestDrain();
  let release!: () => void;
  const held = slow.wrap(
    async () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  )();
  await Promise.resolve();
  await assert.rejects(slow.drain(1), /keep the disposable database/);
  release();
  await held;
  await slow.drain();
});
