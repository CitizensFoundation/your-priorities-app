/** Explicitly invoked browser test. Never included in automatic/CI suites. */
import assert from "node:assert/strict";
import { parseArgs, format } from "node:util";
import { checkOpenAiModelAccess } from "./manual/modelAccess.js";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  apiRoot,
  importManualKey,
  importManualFirecrawlKey,
  manualKeyName,
  manualFirecrawlKeyName,
  requireLiveOptIn,
  resolveManualConfig,
  redactManualText,
} from "./manual/environment.js";
import { BrowserEvidence } from "./manual/interactiveBrowser.js";
import {
  preparePartnerData,
  configurePartnerGraph,
  offlinePartnerOperator,
  boundedPartnerFirecrawl,
  partnerInstructions,
  partnerFirecrawlLimit,
} from "./manual/idahoPartner.js";
import { writePartnerBundle } from "./manual/idahoPartnerReport.js";
import {
  prepareIdahoResearch,
  saveIdahoResearch,
  idahoMaximumCreditsPerRequest,
} from "./manual/idahoResearch.js";
import { saveIdahoCosts } from "./manual/idahoReport.js";
import { archiveIdahoRun } from "./manual/idahoArchive.js";
import { recoverPartnerExports } from "./manual/idahoPartnerExports.js";
import { decodeStage } from "../runner/stageOutput.js";
import { connectorFixtures } from "./regression/connectorFixtures.js";
import type { UsageReservation } from "../budget.js";

import { idahoModelProfile } from "./manual/idaho100Models.js";

const { values } = parseArgs({
  options: {
    "first-50": { type: "boolean" },
    "simulate-followup-timeout": { type: "boolean" },
    "simulate-document-timeout": { type: "boolean" },
    "first-100": { type: "boolean" },
    "model-pilot": { type: "boolean" },
    profile: { type: "string" },
    "app-server-only": { type: "boolean" },
    "total-cap-usd": { type: "string" },
    "processing-cap-usd": { type: "string" },
    "pilot-cap-usd": { type: "string" },
    prepare: { type: "boolean" },
    offline: { type: "boolean" },
    live: { type: "boolean" },
    drive: { type: "boolean" },
    headed: { type: "boolean" },
    source: { type: "string" },
    output: { type: "string" },
    env: { type: "string" },
  },
});
assert.ok(
  [values.prepare, values.offline, values.live].filter(Boolean).length <= 1,
  "Choose prepare, offline or live",
);
assert.ok(
  !(values.offline || values.live) || values.drive,
  "Browser runs require --drive",
);
const modelPilot = Boolean(values["model-pilot"]);
assert.ok(
  [values["first-50"], values["first-100"], modelPilot].filter(Boolean).length <= 1,
  "Choose one cohort",
);
const count = values["first-50"] ? 50 : values["first-100"] ? 100 : 10;
const simulateFollowupTimeout = Boolean(values["simulate-followup-timeout"]);
const simulateDocumentTimeout = Boolean(values["simulate-document-timeout"]);
assert.ok(
  !(simulateFollowupTimeout || simulateDocumentTimeout) || (values.offline && count === 50),
  "Timeout simulation requires the offline 50-job rehearsal",
);
const batch = count > 10;
const profiled = batch || modelPilot;
const combinedCap = values["total-cap-usd"] !== undefined;
assert.ok(!combinedCap || (batch && values["processing-cap-usd"] === undefined),
  "Choose either --total-cap-usd or --processing-cap-usd for a batch");
assert.ok(!modelPilot || values["processing-cap-usd"] === undefined,
  "Use --pilot-cap-usd for the ten-job pilot");
assert.ok(!values["app-server-only"] || (profiled && values.live),
  "App-server-only mode requires a live profiled run");
const outputRoot =
  values.output ??
  (count === 50 && values.live ? path.join(apiRoot, ".live-workflow-manual/results/idaho-50")
    : batch ? `/tmp/skills-first-idaho-${count}`
    : modelPilot ? "/tmp/skills-first-idaho-model-pilot"
    : "/tmp/skills-first-idaho-partner");
function cap(
  name: "processing-cap-usd" | "pilot-cap-usd" | "total-cap-usd",
  offlineDefault: number,
) {
  const value = values[name];
  if (value === undefined) {
    assert.ok(
      !profiled || !values.live,
      `Paid ${count}-record runs require --${name}`,
    );
    return profiled ? offlineDefault * 1e6 : 5_000_000;
  }
  assert.ok(profiled && /^\d+(?:\.\d{1,2})?$/.test(value), `Invalid --${name}`);
  const micros = Math.round(Number(value) * 1e6);
  assert.ok(
    Number.isSafeInteger(micros) && micros > 0 && micros <= 1_000_000_000_000,
  );
  return micros;
}
const pilotCap = cap("pilot-cap-usd", 50);
const totalCap = modelPilot ? pilotCap : cap(combinedCap ? "total-cap-usd" : "processing-cap-usd", 500);
assert.ok(
  !batch || pilotCap < totalCap,
  "The cumulative cap must leave room for the bulk run after the pilot",
);
const firecrawlLimit = batch
  ? partnerFirecrawlLimit * (count / 10 + 1)
  : partnerFirecrawlLimit;
assert.ok(profiled || values.profile === undefined, "Use --profile with a model pilot or a batch");
const profile = profiled ? idahoModelProfile(values.profile) : undefined;
if (values.live) requireLiveOptIn(process.env);
await mkdir(path.resolve(outputRoot), { recursive: true, mode: 0o700 });
const mode = values.live ? "api-key" : values.offline ? "offline" : "prepare";
const output = await mkdtemp(
  path.join(path.resolve(outputRoot), [mode === "api-key" ? "live" : mode, profile?.name].filter(Boolean).join("-") + "-"),
);
const data = await preparePartnerData(
  path.join(output, "input"),
  values.source ? path.resolve(values.source) : undefined,
  count,
);
if (profile)
  await writeFile(
    path.join(output, "model-profile.json"),
    JSON.stringify(
      { name: profile.name, codex: profile.codex, roles: profile.roles, models: profile.models },
      null,
      2,
    ),
  );
if (mode === "prepare") {
  console.info(
    JSON.stringify(
      {
        status: "prepared",
        output,
        profile: profile?.name,
        selection: data.selection,
        credentialsRead: false,
        providerCalls: 0,
        records: count,
        allAgents: true,
        processingCapUsd:
          profiled &&
          !values[modelPilot ? "pilot-cap-usd" : combinedCap ? "total-cap-usd" : "processing-cap-usd"]
            ? null
            : totalCap / 1e6,
        codexCostSeparate: !combinedCap,
        bulkApprovalAllowed: batch,
        next:
          "Use --offline --drive to rehearse. A paid run requires YP_WORKFLOW_MANUAL_LIVE=1 and --live --drive." +
          (batch
            ? " Supply --pilot-cap-usd and either --total-cap-usd (including Codex) or --processing-cap-usd."
            : modelPilot
              ? " Supply --pilot-cap-usd for this ten-record trial."
              : ""),
      },
      null,
      2,
    ),
  );
} else {
  const config = resolveManualConfig(
    {
      trialBudgetMicros: 5_000_000,
      ...(profile
        ? {
            codexModel: profile.codex.model,
            codexReasoningEffort: profile.codex.effort,
            processingModel: profile.processing.id,
            processingReasoningEffort: profile.processing.reasoningEffort,
          }
        : {}),
      codexServiceTier: values.live && !profiled ? "fast" : "regular",
      processingServiceTier: values.live && !profiled ? "fast" : "regular",
    },
    profile?.models,
  );
  config.trialBudgetMicros = pilotCap;
  let openAiCredentialSource: Awaited<ReturnType<typeof importManualKey>> | undefined;
  if (values.live) {
    const credentialFile = path.resolve(
      values.env ?? path.join(apiRoot, "../.envForAgentDoNotViewOnlyImport"),
    );
    openAiCredentialSource = await importManualKey(
      credentialFile, process.env, values.env ? "file" : "environment-or-file",
    );
    await importManualFirecrawlKey(credentialFile);
  } else if (!profiled) {
    config.codexModel = "offline-codex";
    config.processingModel = {
      ...config.processingModel,
      id: "offline-model",
      label: "Offline fixture",
      inputMicrosPerMillion: 2_000_000,
      outputMicrosPerMillion: 8_000_000,
      maxOutputTokens: 4096,
      contextTokens: 200000,
      priceVersion: "fixture-only",
    };
  }
  for (const name of ["log", "info", "warn", "error", "debug"] as const) {
    const original = console[name].bind(console);
    console[name] = (...args: unknown[]) =>
      original(redactManualText(format(...args)));
  }
  const report: Record<string, unknown> = {
    passed: false,
    status: "starting",
    mode,
    openAiCredentialSource,
    startedAt: new Date().toISOString(),
    output,
    sourceRecords: count,
    trialRecords: 10,
    processingCapMicros: totalCap,
    ...(combinedCap ? { totalCapMicros: totalCap } : {}),
    pilotCapMicros: pilotCap,
    codexModel: config.codexModel,
    codexRuntime: values["app-server-only"]
      ? "runc-app-server-only"
      : "sysbox-runc",
    ...(profile ? { profile: profile.name, processingProfile: "model-profile.json" } : {}),
    processingModel: config.processingModel.id,
    codexReasoningEffort: config.codexReasoningEffort,
    processingReasoningEffort: config.processingReasoningEffort,
    codexServiceTier: config.codexServiceTier,
    processingServiceTier: config.processingServiceTier,
    webResearch: true,
    referenceDatasetProvided: false,
    bulkApprovalAllowed: batch,
  };
  const save = () =>
    writeFile(
      path.join(output, "report.json"),
      redactManualText(JSON.stringify(report, null, 2)),
      { mode: 0o600 },
    );
  await save();
  if (values.live) {
    const models = profile?.models ?? [config.processingModel];
    const access = await checkOpenAiModelAccess(process.env[manualKeyName]!, [
      config.codexModel,
      ...models.map(model => model.apiModel ?? model.id),
    ]);
    report.modelAccess = access;
    if (access.invalidKey || access.missing.length) {
      report.status = "failed";
      report.error = access.invalidKey ? "OpenAI rejected the API key." :
        `The OpenAI project cannot access these configured models: ${access.missing.join(", ")}.`;
      await save();
      throw new Error(String(report.error));
    }
    await save();
  }
  const interruption = new AbortController();
  const onSignal = () =>
    interruption.abort(new Error("Partner browser test interrupted"));
  const timeout = setTimeout(
    () =>
      interruption.abort(new Error("Partner browser test deadline reached")),
    (batch ? 24 * 60 : 120) * 60_000,
  );
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  const { startManualHarness } = await import("./manual/harness.js");
  let harness: Awaited<ReturnType<typeof startManualHarness>> | undefined;
  let research: Awaited<ReturnType<typeof prepareIdahoResearch>> | undefined;
  let costs: Awaited<ReturnType<typeof saveIdahoCosts>> | undefined;
  let run: YpWorkflowRun | undefined;
  let records: Record<string, unknown>[] = [];
  const fixtures = values.live ? undefined : connectorFixtures(simulateFollowupTimeout, simulateDocumentTimeout);
  const firecrawl = boundedPartnerFirecrawl(
    fixtures?.firecrawlFetch,
    firecrawlLimit,
  );
  try {
    const evidence = new BrowserEvidence();
    harness = await startManualHarness(config, mode, {
      browserLogin: true,
      appServerOnly: values["app-server-only"],
      codex: "operator",
      offlineTurn: offlinePartnerOperator,
      offlineProcessingDelayMs: profiled ? 0 : 300,
      workspaceBudgetMicros: totalCap,
      ...(profile
        ? {
            quotaBytes: 1024 ** 3,
            additionalModels: profile.models.filter(
              (model) => model.id !== config.processingModel.id,
            ),
          }
        : {}),
      processingConcurrency: 3,
      usageDirectory: output,
      observeBrowserRequest: evidence.observe,
      connectors: {
        firecrawlFetch: firecrawl.firecrawlFetch,
        allowFollowupSearchTimeouts: count === 50,
        live: Boolean(values.live),
        processing: fixtures?.processing,
      },
      manualPage: {
        instructions: batch
          ? `Upload the first ${count} Idaho records, run the ten-record pilot, then review the full-run estimate.`
          : modelPilot
            ? `Upload the first ten Idaho records and run one all-agent pricing trial. Processing cap $${totalCap / 1e6}.`
            : partnerInstructions,
        fixture: data.fixture,
        filename: path.basename(data.fixture),
      },
    });
    research = await prepareIdahoResearch(
      harness,
      values.live
        ? process.env[manualFirecrawlKeyName]!
        : "fixture-firecrawl-key",
    );
    assert.ok(
      research.before.remainingCredits >=
        firecrawlLimit * idahoMaximumCreditsPerRequest,
      "Insufficient Firecrawl credits for the configured request ceiling",
    );
    await configurePartnerGraph(harness, profile, count === 50);
    evidence.requests.length = 0;
    report.url = harness.baseUrl;
    report.status = "driving_browser";
    await save();
    console.info(
      `[idaho-partner] Browser: ${harness.baseUrl}\n[idaho-partner] Evidence: ${output}`,
    );
    const { driveBrowserIdahoPartner } =
      await import("./manual/browserIdahoPartner.js");
    Object.assign(
      report,
      await driveBrowserIdahoPartner(
        harness,
        config,
        data,
        evidence,
        output,
        Boolean(values.headed),
        interruption.signal,
        profile,
        combinedCap,
      ),
    );
    if (simulateFollowupTimeout) {
      const usage = await harness.request<UsageReservation[]>("/usage");
      const timedOut = usage.filter(
        (entry) => entry.evidenceGap === "followup_search_timeout",
      );
      assert.equal(
        timedOut.length,
        2,
        "Expected one simulated timeout in the pilot and one in the bulk run",
      );
      assert.equal(new Set(timedOut.map((entry) => entry.runId)).size, 2);
      assert.equal(new Set(timedOut.map((entry) => entry.recordId)).size, 1);
      report.simulatedFollowupTimeouts = timedOut.map(
        ({ runId, recordId, id }) => ({ runId, recordId, requestId: id }),
      );
    }
    if (simulateDocumentTimeout) {
      const usage = await harness.request<UsageReservation[]>("/usage");
      const held = usage.filter(
        (entry) => entry.evidenceGap === "supplemental_document_timeout",
      );
      assert.equal(new Set(held.map((e) => e.runId)).size, 2);
      assert.equal(held.length, 2);
      assert.equal(new Set(held.map((e) => e.recordId)).size, 1);
      assert.ok(
        held.every(
          (e) =>
            e.status === "unknown" && e.creditUsage?.operation === "scrape",
        ),
      );
      report.simulatedDocumentTimeouts = held.map(
        ({ runId, recordId, id }) => ({ runId, recordId, requestId: id }),
      );
    }
    report.passed = true;
    report.status = "passed";
  } catch (error) {
    report.status = interruption.signal.aborted ? "incomplete" : "failed";
    report.error = redactManualText(
      error instanceof Error ? (error.stack ?? error.message) : String(error),
    );
    process.exitCode = interruption.signal.aborted ? 130 : 1;
  } finally {
    clearTimeout(timeout);
    if (harness) {
      try {
        await harness.drainPaidRequests();
        const snapshot = await harness.request<YpWorkflowSnapshot>("");
        const bulk = snapshot.runs.find((item) => item.mode === "bulk");
        if (!batch) assert.ok(!bulk);
        const pilot = snapshot.runs.find((item) => item.mode === "trial");
        run = bulk?.approvedAt ? bulk : pilot;
        if (batch && pilot && run === bulk)
          await archiveIdahoRun(
            harness,
            pilot,
            path.join(output, "private-pilot-archive"),
          );
        records = JSON.parse(
          await readFile(
            path.join(output, "last-run-results.json"),
            "utf8",
          ).catch(() => "[]"),
        );
        await writeFile(
          path.join(output, "processing-ledger.json"),
          redactManualText(
            JSON.stringify(
              await harness.request<UsageReservation[]>("/usage"),
              null,
              2,
            ),
          ),
          { mode: 0o600 },
        );
        if (run) {
          await writeFile(
            path.join(output, run.mode + "-run.json"),
            JSON.stringify(run, null, 2),
          );
          await archiveIdahoRun(
            harness,
            run,
            path.join(output, "private-run-archive"),
          );
          // A failed paid run must still leave reviewable checkpoint results.
          // This is a local export, never a successful browser-run claim or retry.
          if (!records.length && !report.passed) {
            try {
              const stageId = run.nodeIds
                .toReversed()
                .find((id) => run!.stageOutputs?.[id]);
              const stage = stageId && run.stageOutputs?.[stageId];
              if (stage && stageId) {
                records = decodeStage(
                  await Promise.all(
                    stage.assets.map((asset) =>
                      readFile(harness!.assets.path(1, asset.id), "utf8"),
                    ),
                  ),
                  stage,
                ) as Record<string, unknown>[];
                const recovered = await recoverPartnerExports({
                  output,
                  runId: run.id,
                  records,
                  usage: await harness.request<UsageReservation[]>("/usage"),
                  stage: stageId,
                  method:
                    "Recovered from the last complete, checksum-verified stage snapshot after the browser test stopped.",
                });
                records = recovered.records;
                const values = recovered.verification;
                await writeFile(
                  path.join(output, "last-run-results.json"),
                  JSON.stringify(records, null, 2),
                );
                await writeFile(
                  path.join(output, "value-verification.json"),
                  JSON.stringify(values, null, 2),
                );
                report.recoveredOutput = values.delivery;
              }
            } catch (error) {
              // Artifact recovery must not prevent receipt/cost capture or cleanup.
              report.recoveryError = redactManualText(String(error));
            }
          }
        }
        if (research)
          report.research = await saveIdahoResearch(
            harness,
            output,
            research,
            records,
            firecrawl.paidRequests(),
            run?.id,
          );
        costs = await saveIdahoCosts(
          harness,
          output,
          records.map((row) => String(row.id)),
        );
        report.costs = costs;
      } catch (error) {
        report.diagnosticsError = redactManualText(String(error));
        report.passed = false;
        report.status = "failed";
        process.exitCode = 1;
      }
      try {
        await harness.close();
      } catch (error) {
        report.cleanupError = redactManualText(String(error));
        report.passed = false;
        report.status = "failed";
        process.exitCode = 1;
      }
      report.codexUsage = harness.codexUsage.report();
    }
    try {
      report.partnerBundle = await writePartnerBundle({
        output,
        data,
        mode,
        run,
        records,
        costs,
        processingCapMicros: totalCap,
        profile,
        combinedCap,
        executionPassed: report.passed === true,
        error:
          report.error || report.diagnosticsError || report.cleanupError
            ? "This run did not complete successfully. Stage coverage and record errors identify the available results; private harness diagnostics remain outside this folder."
            : undefined,
      });
    } catch (error) {
      report.bundleError = redactManualText(String(error));
      report.passed = false;
      report.status = "failed";
      process.exitCode = 1;
    }
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    report.finishedAt = new Date().toISOString();
    await save();
    console.info(
      `[idaho-partner] ${report.passed ? "EXECUTION PASS" : "INCOMPLETE / FAIL"}: ${path.join(output, "report.json")}`,
    );
    console.info(
      `[idaho-partner] Share folder: ${path.join(output, "for-partners")}`,
    );
    if (report.error) console.error(report.error);
    delete process.env[manualKeyName];
    delete process.env[manualFirecrawlKeyName];
  }
}
