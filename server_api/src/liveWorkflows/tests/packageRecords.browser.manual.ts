/** Offline browser + PostgreSQL integration. Starts an isolated Unix-socket-only
 * database in a temporary directory. Optional archive is opened read-only. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { parseArgs } from "node:util";
import type { Server } from "node:http";
import express from "express";
import { build } from "esbuild";
import { Sequelize } from "sequelize";
import { chromium, expect, type Browser, type Request } from "@playwright/test";
import { migrateLiveWorkflows } from "../migrate.js";
import { SequelizeWorkflowStore } from "../store.js";
import { PackageRecords } from "../packageRecords.js";
import { AssetService } from "../assets.js";
import { LiveWorkflowsController } from "../controller.js";
import { WorkflowService } from "../workflowService.js";
import { VmBrokerRegistry } from "../services/vmBrokerRegistry.js";
import { ForbiddenError } from "../services/errors.js";
import { HostDirectory, SecretBox } from "../secrets.js";
import { ModelGateway } from "../modelGateway.js";
import { ConnectorService } from "../connectors.js";
import { skillsFirstPackage, validatePackage } from "../packages.js";
import { reviewedResearchFixture } from "./researchFixture.js";
import { checkAnalyzerCohorts } from "./analyzerCohorts.js";
import { packageManifest } from "../runner/packageContract.js";
import { stageChunks } from "../runner/stageOutput.js";
import { fixtureModelsJson } from "./modelFixture.js";
import { workspace, run as makeRun, hostId } from "./memoryStore.js";
import type { IdahoArchive } from "./manual/idahoArchive.js";

interface Step {
  id: string;
  count: number;
  table_columns: string[];
  filters: Record<string, unknown>;
  children: Step[];
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    screenshots: { type: "string" },
    "reference-build": { type: "string" },
  },
});
if (positionals.length > 1)
  throw new Error("Expected at most one saved private-run-archive directory");
const archiveDirectory = positionals[0];
if (values.screenshots) await mkdir(values.screenshots, { recursive: true });
const bin =
  process.env.PG_BINDIR ??
  execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim();
const root = await mkdtemp(path.join(tmpdir(), "yp-record-view-"));
const cluster = path.join(root, "db");
const pg = (name: string, args: string[]) =>
  execFileSync(path.join(bin, name), args, { stdio: "pipe" });
let started = false,
  db: Sequelize | undefined,
  browser: Browser | undefined,
  server: Server | undefined,
  controller: LiveWorkflowsController | undefined;
try {
  pg("initdb", [
    "-D",
    cluster,
    "-A",
    "trust",
    "-U",
    "fixture",
    "--no-locale",
    "--encoding=UTF8",
  ]);
  pg("pg_ctl", [
    "-D",
    cluster,
    "-l",
    path.join(root, "postgres.log"),
    "-o",
    `-k ${root} -c listen_addresses=''`,
    "-w",
    "start",
  ]);
  started = true;
  db = new Sequelize("postgres", "fixture", "", {
    host: root,
    dialect: "postgres",
    logging: false,
  });
  await db.query("CREATE TABLE groups (id integer primary key)");
  await db.query("INSERT INTO groups VALUES (1),(2)");
  await migrateLiveWorkflows(db);
  const store = new SequelizeWorkflowStore(db);
  const state = workspace();
  state.config.budgetMicros = 0;
  state.config.trialBudgetMicros = 0;
  const seed = await skillsFirstPackage();
  state.graph = seed.graph;
  await store.create(state);
  await store.create({ ...workspace(2), id: randomUUID() });
  // Simulate a baseline-only installation. This cluster belongs exclusively to this test.
  await db.query("DROP TABLE yp_live_workflow_records");
  await Promise.all([migrateLiveWorkflows(db), migrateLiveWorkflows(db)]);
  const assets = new AssetService(store, path.join(root, "assets"));
  await mkdir(path.join(assets.root, "1"), { recursive: true });
  await checkAnalyzerCohorts(db, packageManifest(seed.files).view!);
  const records = new PackageRecords(db, assets);
  const r = makeRun(state);
  r.budgetMicros = 0;
  r.graph = seed.graph;
  r.nodeIds = ["analyze", "licenses"];
  r.sourceHash = seed.hash;
  r.status = "paused";
  const quote = "  First | section\n\n  clause |  ";
  const evidence = {
    jobTitle: "Alpha",
    status: "known",
    matchTypeForJobTitle: "exact",
    typeOfOfficialDocument: "statute",
    typeOfDegreeRequirement: "legalRequirement",
    mandatoryDegreeRequirementStatus: "isMandatory",
    sourceUrl: "https://example.org/law",
    evidenceQuote: quote,
    degreeRequirementType: "Explicit Bachelor's",
    reasoning: "First finding.",
  };
  const reviewed = reviewedResearchFixture([evidence]);
  const first = {
    id: "row-a",
    uniqueId: "ID | 180 | Alpha",
    titleCode: "180",
    name: "Alpha",
    jurisdiction: "Idaho, USA",
    citations: reviewed.citations,
    analysis: {
      research: reviewed.analysis.research,
      mandatory: { status: "known", evidence: ["Degree required"] },
      desirable: { evidence: ["Degree preferred by Alpha."] },
      importedMandatoryProposal: {
        isDegreeMandatory: true,
        isDegreeAbsolutelyRequired: false,
      },
    },
    degreeAnalysis: {
      deepResearchResults: [
        evidence,
        { ...evidence, status: "unknown", evidenceQuote: "Second section" },
      ],
      professionalLicenseRequirement: {
        isLicenseRequired: true,
        licenseType: "Driver's License",
      },
      degreeRequirementStatus: {
        isDegreeAbsolutelyRequired: true,
        isDegreeDesirable: true,
      },
    },
  };
  const rows = [
    first,
    {
      ...first,
      id: "row-b",
      analysis: {},
      citations: [],
      name: "Beta",
      level: { name: "Beta", index: 1, count: 2 },
      uniqueId: "ID | 180 | Beta",
      degreeAnalysis: {
        deepResearchResults: [],
        degreeRequirementStatus: { isDegreeDesirable: false },
      },
    },
    {
      ...first,
      id: "row-c",
      analysis: {
        mandatory: { status: "known", evidence: ["Degree required"] },
      },
      errors: ["Model validation failed"],
      citations: [
        { quote: "Separate source passage.", url: "https://example.org/other" },
      ],
      name: "Alpha",
      degreeAnalysis: {
        mandatoryStatusExplanations: {
          degreeRequirementExplanation: "Only matching source row",
        },
        deepResearchResults: [],
        degreeRequirementStatus: {
          isDegreeAbsolutelyRequired: true,
          isDegreeDesirable: null,
        },
      },
    },
  ];
  const stage = stageChunks(rows as YpWorkflowJson);
  const bytes = Buffer.from(stage.chunks[0]),
    id = randomUUID();
  await writeFile(assets.path(1, id), bytes);
  r.stageOutputs = {
    analyze: {
      originRunId: r.id,
      sourceHash: r.sourceHash,
      checksum: stage.checksum,
      fingerprint: "fixture",
      assets: [
        {
          id,
          name: "stage.json",
          source: "artifact",
          version: 1,
          createdAt: r.createdAt,
          contentType: "text/plain",
          bytes: bytes.length,
          checksum: stage.checksum,
          stagePart: { runId: r.id, nodeId: "analyze", part: 0, parts: 1 },
        },
      ],
    },
  };
  await store.transact(1, async (tx) => {
    await tx.put("seed", "initial", seed);
    await tx.put("source", seed.hash, seed);
    await tx.put("asset", id, r.stageOutputs!.analyze.assets[0]);
    await tx.put("run", r.id, r);
  });
  let builds = 0;
  db.addHook("afterQuery", "count-builds", (_options, query) => {
    if (
      (query as { sql?: string }).sql?.includes(
        "CREATE TEMP TABLE pending_workflow_records",
      )
    )
      builds++;
  });
  try {
    await Promise.all([
      records.synchronize(1, r.id),
      records.synchronize(1, r.id),
    ]);
    assert.equal(builds, 1, "only the first writer should build the index");
  } finally {
    db.removeHook("afterQuery", "count-builds");
  }

  // Hold a real records read mid-query. A second reader must be able to
  // finish while a writer must still be excluded from replacing the index.
  let releaseReader!: () => void;
  const gate = new Promise<void>((resolve) => {
    releaseReader = resolve;
  });
  let reading = false;
  db.addHook("afterQuery", "overlapping-reads", async (_options, query) => {
    if (
      !(query as { sql?: string }).sql?.includes(
        "count(DISTINCT identity)::int total",
      )
    )
      return;
    reading = true;
    await gate;
  });
  const firstRead = records.page(1, r.id, {});
  let secondRead: Promise<void> | undefined;
  try {
    await expect.poll(() => reading).toBe(true);
    const [attempt] = await db.query(
      "SELECT pg_try_advisory_xact_lock($1::int, hashtext($2)) AS acquired",
      { bind: [1, r.id] },
    );
    assert.deepEqual(attempt, [{ acquired: false }]);
    let finished = false;
    secondRead = records.analyzer(1, r.id, "revision").then(() => {
      finished = true;
    });
    await expect.poll(() => finished).toBe(true);
  } finally {
    db.removeHook("afterQuery", "overlapping-reads");
    releaseReader();
    await Promise.all([firstRead, secondRead]);
  }
  // Queue a real search behind the run lock. It must stop before resolving
  // the stage and issuing count/page queries when the caller disconnects.
  const held = await db.transaction();
  const cancelled = new AbortController();
  let selectedStage = false;
  try {
    await db.query("SELECT pg_advisory_xact_lock($1::int, hashtext($2))", {
      bind: [1, r.id],
      transaction: held,
    });
    const query = records.analyzer(
      1,
      r.id,
      "query",
      { free_text: "superseded" },
      () => {
        selectedStage = true;
      },
      cancelled.signal,
    );
    await expect
      .poll(async () => {
        const [waiting] = await db!.query(
          "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted",
        );
        return waiting.length;
      })
      .toBe(1);
    cancelled.abort();
    const stopped = assert.rejects(query, { name: "AbortError" });
    await held.commit();
    await stopped;
    assert.equal(selectedStage, false);
  } finally {
    if (!cancelled.signal.aborted) await held.rollback();
  }
  const page = await records.page(1, r.id, {});
  assert.equal(page.total, 2);
  assert.ok(!Object.hasOwn(page.rows[0].data, "_ordinal"));
  assert.equal(
    (
      await records.page(1, r.id, {
        filters: JSON.stringify({ degreeRequired: null }),
      })
    ).total,
    1,
  );
  const detail = await records.detail(1, r.id, first.id, {});
  assert.ok(page.stageStamp);
  assert.equal(page.stageStamp, detail.stageStamp);
  assert.equal(detail.related.length, 5);
  assert.equal(detail.related[0].recordId, "row-c");
  assert.equal(
    detail.related.some(
      (row) => row.recordType === "citation" && row.parentRecordId === "row-c",
    ),
    true,
  );
  await assert.rejects(() => records.page(2, r.id, {}), /not found/i);
  await assert.rejects(
    () => records.page(1, r.id, { sort: "private" }),
    /Unknown/,
  );
  await assert.rejects(
    () => records.page(1, r.id, { filters: '{"private":true}' }),
    /Unknown/,
  );
  // An invalid next stage must leave all of the prior rows and their cursor intact.
  r.stageOutputs.licenses = {
    ...r.stageOutputs.analyze,
    checksum: "0".repeat(64),
  };
  await store.transact(1, (tx) => tx.put("run", r.id, r));
  await assert.rejects(() => records.synchronize(1, r.id), /checksum/i);
  delete r.stageOutputs.licenses;
  await store.transact(1, (tx) => tx.put("run", r.id, r));
  assert.equal((await records.page(1, r.id, {})).total, 2);

  const hosts = new HostDirectory(
    JSON.stringify([
      { id: hostId, name: "fixture", token: "x".repeat(32), rootPath: root },
    ]),
  );
  const secrets = new SecretBox(Buffer.alloc(32, 7).toString("base64"));
  const service = new WorkflowService(
    store,
    new VmBrokerRegistry(),
    hosts,
    secrets,
    new ModelGateway(store, fixtureModelsJson, async () => {
      throw new Error("Offline test");
    }),
    new ConnectorService(store, secrets, async () => {
      throw new Error("Offline test");
    }),
  );
  // Removing a view from the current workspace cannot change a historical run.
  await store.transact(1, (tx) =>
    tx.put("workspace", "manifest", {
      ...packageManifest(seed.files),
      view: undefined,
    }),
  );
  const snapshot = await service.snapshot(1, { userId: 1, admin: true });
  assert.deepEqual(snapshot.packageViewsBySource?.[seed.hash], page.view);
  controller = new LiveWorkflowsController({
    service,
    assets,
    records,
    groupChoices: async () => [],
    groupAccess: async (groupId, userId) => {
      if (groupId !== 1 || userId !== 10) throw new ForbiddenError();
      return { userId, admin: false };
    },
  });
  await controller.ready;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 10 };
    next();
  });
  if (values["reference-build"]) {
    app.use(
      "/reference-assets",
      express.static(path.resolve(values["reference-build"])),
    );
    app.use((req, _res, next) => {
      if (/^\/api\/(status|query|analysis-tree)(\/|$)/.test(req.path))
        req.url = req.url.replace(
          "/api/",
          `/api/live-workflows/groups/1/runs/${r.id}/analyzer/`,
        );
      next();
    });
  }
  app.use(controller.path, controller.router);
  const client = fileURLToPath(
    new URL("../../../../webApps/client/", import.meta.url),
  );
  const js = await build({
    entryPoints: [path.join(client, "src/live-workflows/yp-live-workflow.ts")],
    tsconfig: path.join(client, "tsconfig.json"),
    bundle: true,
    format: "esm",
    platform: "browser",
    write: false,
  });
  app.get("/ui.js", (_req, res) =>
    res.type("application/javascript").send(js.outputFiles[0].text),
  );
  app.get("/", (_req, res) =>
    res
      .type("html")
      .send(
        '<yp-live-workflow groupid="1"></yp-live-workflow><script type="module" src="/ui.js"></script>',
      ),
  );
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = `http://127.0.0.1:${address.port}`;
  assert.equal(
    (await fetch(origin + `/api/live-workflows/groups/2/runs/${r.id}/records`))
      .status,
    403,
  );
  browser = await chromium.launch();
  const tab = await browser.newPage({ viewport: { width: 1440, height: 940 } });
  const errors: string[] = [];
  tab.on("pageerror", (e) => errors.push(e.message));
  await tab.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  await tab.goto(origin, { waitUntil: "domcontentloaded" });
  await tab
    .getByRole("button", { name: "Job Requirements", exact: true })
    .click();
  const frame = tab.frameLocator('iframe[title="Skills-First Analyzer"]');
  const header = frame.locator("header");
  await expect(frame.locator("yp-skills-first:defined")).toHaveCount(1);
  await expect(header).toContainText("2 job titles indexed");
  await expect(header).toContainText("Idaho");
  const fixturePath = `/api/live-workflows/groups/1/runs/${r.id}/analyzer`;
  assert.equal(
    (
      await fetch(
        origin + fixturePath.replace("/groups/1/", "/groups/2/") + "/view",
      )
    ).status,
    403,
  );
  assert.equal(
    (await fetch(origin + fixturePath + "/query", { method: "POST" })).status,
    403,
  );
  for (const [preference, name] of [
    ["TRUE", "Alpha"],
    ["FALSE", "Beta"],
  ]) {
    const response = await fetch(origin + fixturePath + "/query", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin },
      body: JSON.stringify({
        action: "query",
        filters: { isDegreeDesirable: preference },
        columns: ["name", "isDegreeDesirable"],
        dedupe: true,
      }),
    });
    assert.equal(response.status, 200);
    const result = (await response.json()) as {
      total: number;
      rows: { name: string }[];
    };
    assert.equal(result.total, 1);
    assert.equal(result.rows[0].name, name);
  }
  for (const area of [
    "job_description_analysis",
    "occupational_license_analysis",
    "legal_research_analysis",
  ]) {
    const response = await fetch(
      origin + fixturePath + "/analysis-tree/" + area,
    );
    assert.equal(response.status, 200);
    const tree = (await response.json()) as {
      dataset_state: string;
      root_steps: Step[];
    };
    assert.equal(tree.dataset_state, "ID");
    assert.ok(tree.root_steps.length);
    const pending = [...tree.root_steps];
    while (pending.length) {
      const step = pending.pop()!;
      pending.push(...step.children);
      const matches = await fetch(origin + fixturePath + "/query", {
        method: "POST",
        headers: { "Content-Type": "application/json", origin },
        body: JSON.stringify({
          action: "query",
          filters: step.filters,
          columns: step.table_columns,
          limit: 1,
          dedupe: true,
        }),
      });
      assert.equal(matches.status, 200, step.id);
      assert.equal(
        ((await matches.json()) as { total: number }).total,
        step.count,
        step.id,
      );
    }
  }
  // Only one of the two jobs has a degree decision. Its driver's license
  // is an explicit occupational negative, while the other job is unresolved.
  await expect(
    frame.getByText("Of 1 job assessed, 1 requires a degree."),
  ).toBeVisible();
  await frame.getByRole("button", { name: /^Occupational Licenses/ }).click();
  await expect(
    frame.getByText("Of 1 job assessed, 0 require an occupational license."),
  ).toBeVisible();
  await expect(
    frame.getByText(
      "The requirement remains unresolved for 1 of 2 accessible jobs.",
    ),
  ).toBeVisible();
  await frame.getByRole("button", { name: /^Legal Research/ }).click();
  await expect(frame.locator("h1")).toContainText("an undergraduate degree mandate for 1 job");
  const legalStep = frame.locator('[data-row-id="legal_sum_nolic"]');
  await legalStep.locator("button").first().click();
  await expect(
    frame.getByRole("cell", { name: "known", exact: true }),
  ).toBeVisible();
  await expect(frame.locator("tbody tr")).toHaveCount(1);
  await frame
    .getByRole("button", { name: "Show analysis", exact: true })
    .click();
  await legalStep
    .getByRole("button", { name: /where the law's degree level is/ })
    .click();
  const editedQuery = tab.waitForRequest(
    (req) =>
      req.url().endsWith("/analyzer/query") &&
      req.postDataJSON()?.filters?.degreeRequirementType?.in?.length === 3,
  );
  await frame.getByText("Implicit Associate's", { exact: true }).click();
  const changedFilters = (await editedQuery).postDataJSON().filters;
  assert.deepEqual(changedFilters.matchTypeForJobTitle, {
    in: ["exact", "partial"],
  });
  assert.deepEqual(changedFilters.error, { is_null: true });
  assert.equal(changedFilters.findingStatus, "known");
  await expect(legalStep).toContainText(/edited/i);
  await expect(legalStep).not.toContainText(
    /% of|jobs with a reviewed undergraduate mandate/,
  );
  await tab.keyboard.press("Escape");
  await frame.getByRole("button", { name: "Story", exact: true }).click();
  await frame.getByRole("button", { name: "Analyst", exact: true }).click();
  await legalStep
    .getByRole("button", { name: /where the law's degree level is/ })
    .click();
  await expect(
    frame.getByRole("checkbox", { name: "Implicit Associate's" }),
  ).not.toBeChecked();
  await tab.keyboard.press("Escape");
  await legalStep.getByRole("button", { name: /title match/ }).click();
  const afterStory = tab.waitForRequest(
    (req) =>
      req.url().endsWith("/analyzer/query") &&
      req.postDataJSON()?.filters?.matchTypeForJobTitle?.in?.length === 1,
  );
  await frame.getByRole("checkbox", { name: /partial/ }).uncheck();
  assert.deepEqual(
    (await afterStory).postDataJSON().filters.degreeRequirementType,
    changedFilters.degreeRequirementType,
  );
  await tab.keyboard.press("Escape");
  await frame.getByRole("button", { name: /Clear selection/ }).click();
  for (const [column, op, field] of [
    ["Evidence Status", "is_exactly", "findingStatus"],
    ["jobTitleLegal", "is_empty", "jobTitleLegal"],
  ]) {
    await frame.locator('[data-row-id="legal_ex"] button').first().click();
    await expect(
      frame.getByRole("cell", { name: "known", exact: true }),
    ).toBeVisible();
    await frame
      .getByRole("button", { name: new RegExp("^" + column, "i") })
      .click();
    await frame.getByRole("button", { name: /Filter by condition/ }).click();
    await frame
      .locator("select")
      .filter({ has: frame.locator('option[value="is_empty"]') })
      .selectOption(op);
    if (op === "is_exactly")
      await frame.getByPlaceholder("Value", { exact: true }).fill("unknown");
    const request = tab.waitForRequest(
      (req) =>
        req.url().endsWith("/analyzer/query") &&
        req.postDataJSON()?.action === "query" &&
        !req.postDataJSON()?.aggregation,
    );
    await frame.getByRole("button", { name: "OK", exact: true }).click();
    assert.deepEqual((await request).postDataJSON().filters[field], { in: [] });
    await expect(frame.getByText("No matching jobs found")).toBeVisible();
    await frame.getByRole("button", { name: /Clear selection/ }).click();
  }
  await frame.getByRole("button", { name: /^Degree Requirements/ }).click();
  await frame.locator('[data-row-id="deg_1"] button').first().click();
  await expect(
    frame.getByText("Job descriptions with no recorded error", { exact: true }),
  ).toBeVisible();
  const analysisDetails = frame.locator("#analysis-details");
  const search = frame.getByPlaceholder("Search within view…");
  await expect(analysisDetails).toBeHidden();
  const searchRequests: string[] = [];
  const trackSearch = (req: Request) => {
    if (req.url().endsWith("/analyzer/query") && req.postDataJSON()?.free_text)
      searchRequests.push(req.postDataJSON().free_text);
  };
  tab.on("request", trackSearch);
  await search.pressSequentially("Beta", { delay: 25 });
  await expect(
    frame.getByRole("cell", { name: "Alpha", exact: true }),
  ).toHaveCount(0);
  await expect(
    frame.getByRole("cell", { name: "Beta", exact: true }),
  ).toBeVisible();
  await frame
    .getByRole("button", { name: "Show analysis", expanded: false })
    .click();
  await expect(analysisDetails.locator('[data-row-id="deg_1"]')).toBeVisible();
  await frame
    .getByRole("button", { name: "Hide analysis", expanded: true })
    .click();
  await expect(analysisDetails).toBeHidden();
  await expect(search).toHaveValue("Beta");
  tab.off("request", trackSearch);
  assert.deepEqual(searchRequests, ["Beta"]);
  await expect(
    frame.getByRole("cell", { name: "Alpha", exact: true }),
  ).toHaveCount(0);
  await frame.getByRole("button", { name: /Clear selection/ }).click();
  await expect(analysisDetails).toBeVisible();
  await expect(search).toHaveCount(0);
  await frame.getByRole("button", { name: "Story", exact: true }).click();
  await frame
    .getByRole("button", { name: /Filter this in the analyst view/ })
    .first()
    .click();
  await expect(
    frame.getByRole("cell", { name: "Beta", exact: true }),
  ).toBeVisible();
  await frame
    .getByRole("button", { name: "Show analysis", exact: true })
    .click();
  await frame.locator("[data-row-id=deg_2] button").first().click();
  await expect(frame.getByText(/Degree Required is yes/i)).toBeVisible();
  await frame.getByRole("button", { name: "Story", exact: true }).click();
  await frame.getByRole("button", { name: "Analyst", exact: true }).click();
  await expect(frame.locator("[data-row-id=deg_2]")).toBeVisible();
  await expect(frame.getByText(/Degree Required is yes/i)).toBeVisible();
  await expect(
    frame.getByRole("cell", { name: "Beta", exact: true }),
  ).toHaveCount(0);
  await frame.getByRole("button", { name: "All data", exact: true }).click();
  await frame.getByRole("button", { name: /^Job Title/ }).click();
  await frame.getByRole("button", { name: "Sort Z to A" }).click();
  await expect(frame.locator("tbody tr").first()).toContainText("Beta");
  await expect(frame.getByText("3 source rows (2 unique jobs)")).toBeVisible();
  await expect(
    frame.getByRole("cell", { name: "Alpha", exact: true }),
  ).toHaveCount(2);
  await expect(
    frame.getByRole("row").filter({ hasText: "row-c" }),
  ).toContainText("Failed");
  // A copied source ID isolates one row, and the shared business ID finds both.
  const sourceIds = frame.getByRole("cell", { name: /^row-[abc]$/ });
  await search.fill("row-c");
  await expect(sourceIds).toHaveText(["row-c"]);
  await search.fill(first.uniqueId);
  await expect(sourceIds).toHaveCount(2);
  await expect(
    frame.getByRole("cell", { name: "row-b", exact: true }),
  ).toHaveCount(0);
  await search.clear();
  await expect(sourceIds).toHaveCount(3);
  await tab.route(
    "**/analyzer/query",
    (route) => {
      const body = route.request().postDataJSON();
      assert.equal(body.columns, "all");
      assert.equal(body.filters.sourceRecordId, "row-a");
      return route.fulfill({ status: 400, body: "detail failure" });
    },
    { times: 1 },
  );
  await frame.getByRole("cell", { name: "row-a", exact: true }).click();
  await expect(frame.getByRole("alert")).toContainText("full job details");
  await expect(
    frame.getByRole("heading", { name: "[180] Alpha", exact: true }),
  ).toHaveCount(0);
  await frame.getByRole("button", { name: "Retry details" }).click();
  const help = frame
    .getByRole("button", { name: "Glossary: uniqueId", exact: true })
    .first();
  await help.click();
  const drawer = frame.getByRole("complementary", { name: "Glossary" });
  await expect(drawer.locator("#gd-field-uniqueId")).toBeVisible();
  await expect(
    drawer.getByRole("button", { name: "Close the glossary" }),
  ).toBeFocused();
  await tab.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(
    frame.getByRole("heading", { name: "[180] Alpha", exact: true }),
  ).toBeVisible();
  assert.equal(
    await frame
      .getByText(first.uniqueId, { exact: true })
      .first()
      .textContent(),
    first.uniqueId,
  );
  await expect(
    frame.locator(
      'dt:has-text("Imported proposal for mandatory degree or credential") + dd',
    ),
  ).toHaveText("Yes");
  await expect(
    frame.locator(
      'dt:has-text("Imported proposal for absolute degree requirement") + dd',
    ),
  ).toHaveText("No");
  await frame.locator("summary", { hasText: "Legal findings · 1" }).click();
  assert.equal(
    await frame
      .locator("details[open]")
      .getByText(/First \| section/)
      .first()
      .textContent(),
    quote,
  );
  await frame.locator("summary", { hasText: "Legal findings · 1" }).click();
  await frame.locator("summary", { hasText: "Legal findings · 2" }).click();
  await expect(frame.locator("details[open]")).toContainText("Second section");
  const duplicate = frame.locator('[data-source-record="row-c"]');
  await duplicate.locator("summary").first().click();
  await expect(duplicate).toContainText("Only matching source row");
  await expect(duplicate).toContainText("Model validation failed");
  await expect(duplicate).not.toContainText("Degree preferred by Alpha.");
  await expect(
    frame.getByText("Degree preferred by Alpha.", { exact: true }),
  ).toBeVisible();
  await expect(frame.locator('[data-evidence-for="row-a"]')).not.toContainText(
    "Separate source passage.",
  );
  await duplicate.locator("summary", { hasText: "Citations · 1" }).click();
  await expect(duplicate.getByText("Separate source passage.")).toBeVisible();
  await frame.getByRole("cell", { name: "Beta", exact: true }).click();
  await expect(
    frame.getByRole("heading", { name: "[180] Beta", exact: true }),
  ).toBeVisible();
  await expect(
    frame.locator("summary", { hasText: "Legal findings" }),
  ).toHaveCount(0);
  await search.fill("Only matching source row");
  await expect(
    frame.getByRole("cell", { name: "Beta", exact: true }),
  ).toHaveCount(0);
  await frame.getByRole("cell", { name: "Alpha", exact: true }).click();
  await expect(
    frame.getByText("Only matching source row", { exact: true }),
  ).toBeVisible();
  const otherSource = frame.locator('[data-source-record="row-a"]');
  await otherSource.locator("summary").first().click();
  await expect(otherSource.locator("blockquote")).toHaveText(
    "Degree preferred by Alpha.",
  );
  await expect(
    otherSource.locator('[data-evidence-for="row-a"] summary'),
  ).toHaveCount(3);
  await expect(
    frame.locator('[data-evidence-for="row-c"] summary'),
  ).toHaveCount(1);
  await tab.route(
    "**/analyzer/query",
    (route) => route.fulfill({ status: 400, body: "fixture failure" }),
    { times: 1 },
  );
  await search.fill("Beta");
  await expect(frame.getByRole("alert")).toContainText("Couldn’t load");
  await expect(
    frame.getByRole("cell", { name: "Alpha", exact: true }),
  ).toHaveCount(0);
  await frame.getByRole("button", { name: "Retry" }).click();
  await expect(
    frame.getByRole("cell", { name: "Beta", exact: true }),
  ).toBeVisible();
  await expect(
    frame.getByRole("cell", { name: "Alpha", exact: true }),
  ).toHaveCount(0);
  // Keep a distinct-values response in flight during a change of search.
  let releaseOld!: () => void;
  const heldResponse = new Promise<void>((resolve) => {
    releaseOld = resolve;
  });
  const oldLookup = tab.waitForRequest(
    (req) =>
      req.url().endsWith("/analyzer/query") &&
      req.postDataJSON().aggregation_column === "titleCode",
  );
  await tab.route(
    "**/analyzer/query",
    async (route) => {
      assert.equal(route.request().postDataJSON().free_text, "Beta");
      await heldResponse;
      await route.fulfill({
        json: { status: "ok", aggregation_result: ["obsolete"] },
      });
    },
    { times: 1 },
  );
  await frame.getByRole("button", { name: /^Code/ }).click();
  await oldLookup;
  await frame.getByRole("button", { name: "Cancel", exact: true }).click();
  await search.fill("Alpha");
  await expect(
    frame.getByRole("cell", { name: "row-a", exact: true }),
  ).toBeVisible();
  await frame.getByRole("button", { name: /^Code/ }).click();
  await expect(frame.getByRole("checkbox", { name: "180" })).toBeVisible();
  releaseOld();
  await frame.getByRole("button", { name: "Cancel", exact: true }).click();
  await frame.getByRole("button", { name: /^Code/ }).click();
  await expect(frame.getByRole("checkbox", { name: "180" })).toBeVisible();
  await expect(frame.getByText("obsolete")).toHaveCount(0);
  await frame.getByRole("button", { name: "Cancel", exact: true }).click();

  // The same column menu must follow changes to the table's text search.
  for (const title of ["Beta", "Alpha"]) {
    await search.fill(title);
    await expect(
      frame.getByRole("cell", { name: title, exact: true }).first(),
    ).toBeVisible();
    const valuesRequest = tab.waitForRequest(
      (req) =>
        req.url().endsWith("/analyzer/query") &&
        req.postDataJSON().aggregation_column === "name",
    );
    await frame.getByRole("button", { name: /^Job Title/ }).click();
    assert.equal((await valuesRequest).postDataJSON().free_text, title);
    await expect(frame.getByRole("checkbox", { name: title })).toBeVisible();
    await expect(frame.getByRole("checkbox")).toHaveCount(1);
    await frame.getByRole("button", { name: "Cancel", exact: true }).click();
  }
  // A blank processing error identifies a successful source row.
  await search.fill("");
  await expect(frame.getByText("3 source rows (2 unique jobs)")).toBeVisible();
  const processing = frame.getByRole("button", { name: /^Processing/ });
  const blanks = frame.getByRole("checkbox", { name: "(Blanks)" });
  const failure = frame.getByRole("checkbox", {
    name: "Model validation failed",
  });
  const applyValues = frame.getByRole("button", { name: "OK", exact: true });
  await processing.click();
  await expect(blanks).toBeChecked();
  await failure.uncheck();
  await applyValues.click();
  await expect(frame.getByText("2 source rows (2 unique jobs)")).toBeVisible();
  await expect(
    frame.getByRole("cell", { name: "row-c", exact: true }),
  ).toHaveCount(0);
  await processing.click();
  await failure.check();
  await blanks.uncheck();
  await applyValues.click();
  await expect(frame.getByText("1 source row (1 unique job)")).toBeVisible();
  await expect(
    frame.getByRole("cell", { name: "row-c", exact: true }),
  ).toBeVisible();
  await frame.getByRole("button", { name: "Clear all column filters" }).click();
  await expect(frame.getByText("3 source rows (2 unique jobs)")).toBeVisible();

  // A complement over just the one visible choice would silently match
  // everything once the search is cleared. Reject the oversize selection.
  const changeError = (message: string) =>
    db!.query(
      `UPDATE yp_live_workflow_records SET data=jsonb_set(data,'{error}',to_jsonb($2::text))
     WHERE "groupId"=1 AND "runId"=$1 AND "recordId"='row-c'`,
      { bind: [r.id, message] },
    );
  await changeError("x".repeat(2001));
  await search.fill("Only matching source row");
  await expect(frame.getByText("1 source row (1 unique job)")).toBeVisible();
  await processing.click();
  await frame.getByRole("button", { name: "Clear", exact: true }).click();
  await frame.getByRole("checkbox").check();
  await expect(applyValues).toBeDisabled();
  await expect(frame.getByRole("alert")).toContainText("2,000 characters");
  await frame.getByRole("button", { name: "Cancel", exact: true }).click();
  await changeError("Model validation failed");

  // Add temporary rows only to this disposable index. Selecting a single
  // source ID must send one inclusion to both the table and the sibling menu.
  await db.query(
    `INSERT INTO yp_live_workflow_records
    ("groupId","runId","recordType","recordId",identity,data)
    SELECT 1,$1,'job','bulk-'||i,'b:bulk-'||i,jsonb_build_object('name', 'Bulk '||i)
    FROM generate_series(1,9999) i`,
    { bind: [r.id] },
  );
  await search.fill("");
  await expect(frame.getByText(/10,002 source rows/)).toBeVisible();
  await frame.getByRole("button", { name: /^Source record ID/i }).click();
  await expect(frame.getByText("More values available")).toBeVisible({
    timeout: 15000,
  });
  await expect(frame.getByRole("checkbox")).toHaveCount(100);
  await frame.getByRole("button", { name: "Clear", exact: true }).click();
  const firstValue = frame.getByRole("checkbox", {
    name: "bulk-1",
    exact: true,
  });
  await firstValue.check();
  await frame.getByRole("button", { name: "Next values" }).click();
  await expect(frame.getByText("101–200", { exact: true })).toBeVisible();
  await expect(frame.getByRole("checkbox")).toHaveCount(100);
  await expect(firstValue).toHaveCount(0);
  await frame.getByRole("button", { name: "Previous values" }).click();
  await expect(firstValue).toBeChecked();
  await firstValue.uncheck();
  const valueRequest = tab.waitForRequest(
    (req) =>
      req.url().endsWith("/analyzer/query") &&
      req.postDataJSON().value_search === "row-b",
  );
  await frame.getByPlaceholder("Search values…").fill("row-b");
  assert.equal((await valueRequest).postDataJSON().offset, 0);
  await frame.getByRole("checkbox", { name: "row-b", exact: true }).check();
  await expect(frame.getByRole("checkbox")).toHaveCount(1);
  await expect(frame.getByText("More values available")).toHaveCount(0);
  const tableRequest = tab.waitForRequest(
    (req) =>
      req.url().endsWith("/analyzer/query") &&
      req.postDataJSON().filters?.sourceRecordId,
  );
  await frame.getByRole("button", { name: "OK", exact: true }).click();
  assert.deepEqual((await tableRequest).postDataJSON().filters.sourceRecordId, {
    include_values: ["row-b"],
  });
  await expect(frame.getByText("1 source row (1 unique job)")).toBeVisible();
  const siblingRequest = tab.waitForRequest(
    (req) =>
      req.url().endsWith("/analyzer/query") &&
      req.postDataJSON().aggregation_column === "name",
  );
  await frame.getByRole("button", { name: /^Job Title/ }).click();
  assert.deepEqual(
    (await siblingRequest).postDataJSON().filters.sourceRecordId,
    { include_values: ["row-b"] },
  );
  await expect(frame.getByRole("checkbox", { name: "Beta" })).toBeVisible();
  await frame.getByRole("button", { name: "Cancel", exact: true }).click();
  await db.query(
    `DELETE FROM yp_live_workflow_records WHERE "groupId"=1 AND "runId"=$1
    AND "recordId" LIKE 'bulk-%'`,
    { bind: [r.id] },
  );
  await frame.getByRole("button", { name: "Glossary", exact: true }).click();
  await frame.getByPlaceholder("Search terms and fields").fill("Unique ID");
  await expect(
    frame.getByText("Unique ID", { exact: true }).first(),
  ).toBeVisible();

  if (values["reference-build"]) {
    // Both independently built UIs receive the same fixture data and local fonts.
    const reference = await browser.newPage();
    const integrated = await browser.newPage();
    const cssURL = await tab
      .frames()
      .find((f) => f.url().includes("/analyzer/view"))!
      .locator('link[rel="stylesheet"]')
      .getAttribute("href");
    assert.ok(cssURL);
    const css = await (await fetch(origin + cssURL)).text();
    const fontCSS = [...css.matchAll(/@font-face\s*\{[^}]+\}/g)]
      .map((m) => m[0])
      .join("\n");
    assert.ok(fontCSS.includes("woff2"));
    for (const page of [reference, integrated]) {
      await page.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (url.hostname === "fonts.googleapis.com")
          return route.fulfill({
            contentType: "text/css",
            body: fontCSS.replaceAll("url(/api/", "url(" + origin + "/api/"),
          });
        return url.origin === origin ? route.continue() : route.abort();
      });
    }
    for (const [width, height] of [
      [1440, 940],
      [390, 844],
    ]) {
      const captures: Buffer[] = [];
      for (const [page, route, label] of [
        [reference, "/reference-assets/", "reference"],
        [integrated, fixturePath + "/view", "integrated"],
      ] as const) {
        await page.setViewportSize({ width, height });
        await page.goto(origin + route);
        await expect(page.locator("[data-row-id]").first()).toBeVisible();
        await page.evaluate("document.fonts.ready.then(() => undefined)");
        captures.push(
          await page.screenshot({
            animations: "disabled",
            path:
              values.screenshots &&
              path.join(values.screenshots, `comparison-${width}-${label}.png`),
          }),
        );
      }
      assert.ok(
        captures[0].equals(captures[1]),
        `The reference and integrated Analyst screens differ at ${width}px`,
      );
    }
    await reference.close();
    await integrated.close();
    console.log(
      "Original ZIP and integrated Analyst screens rendered identically at desktop and mobile sizes.",
    );
  }

  if (archiveDirectory) {
    const archive = JSON.parse(
      await readFile(path.join(archiveDirectory, "archive.json"), "utf8"),
    ) as IdahoArchive;
    assert.equal(
      validatePackage(archive.source.files).hash,
      archive.run.sourceHash,
    );
    for (const a of archive.assets) {
      const content = await readFile(
        path.join(archiveDirectory, "assets", a.id),
      );
      assert.equal(content.length, a.bytes);
      assert.equal(
        createHash("sha256").update(content).digest("hex"),
        a.checksum,
      );
      await writeFile(assets.path(1, a.id), content, { flag: "wx" });
    }
    await store.transact(1, async (tx) => {
      // The replay workspace contains a single archived paid run.
      tx.state.config.budgetMicros = archive.run.budgetMicros;
      tx.state.spentMicros = archive.run.spentMicros;
      tx.state.reservedMicros = archive.run.reservedMicros;
      await tx.put("source", archive.run.sourceHash, archive.source);
      for (const asset of archive.assets)
        await tx.put("asset", asset.id, asset);
      await tx.put("run", archive.run.id, archive.run);
    });
    const restored = await records.page(1, archive.run.id, { limit: 100 });
    assert.equal(restored.total, 50);
    assert.equal(
      new Set(restored.rows.map((row) => row.data.titleCode)).size,
      31,
    );
    await tab.reload({ waitUntil: "domcontentloaded" });
    await tab
      .getByRole("button", { name: "Job Requirements", exact: true })
      .click();
    await tab
      .locator("yp-skills-first-records")
      .getByRole("combobox", { name: "Analysis run", exact: true })
      .selectOption(archive.run.id);
    await expect(header).toContainText("50 job titles indexed");
    const degreeHeadline =
      "No mandatory college degree was identified in the 50 uploaded descriptions.";
    await expect(
      frame.getByRole("heading", { name: degreeHeadline }),
    ).toBeVisible();
    const runCap = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 4,
    }).format(archive.run.budgetMicros / 1e6);
    await expect(tab.locator(".cost")).toContainText(
      "Selected run cap " + runCap,
    );
    await expect(tab.getByText(/24 of 50 processed/)).toBeVisible();
    await expect(frame.getByText("The funnel", { exact: true })).toBeVisible();
    await frame.locator('[data-row-id="deg_1"] button').first().click();
    await expect(
      frame
        .getByRole("cell", {
          name: String(restored.rows[0].data.name),
          exact: true,
        })
        .first(),
    ).toBeVisible();
    await expect(analysisDetails).toBeHidden();
    await tab
      .frames()
      .find((f) => f.url().includes("/analyzer/view"))!
      .evaluate("document.fonts.ready.then(() => undefined)");
    await tab.evaluate("window.scrollTo({top: 0, behavior: 'instant'})");
    // Playwright's bounding boxes include the iframe offset in the workflow page.
    const table = frame.getByRole("table");
    const tableHeader = await table.locator("thead").boundingBox();
    const scroller = await table.locator("..").boundingBox();
    assert.ok(tableHeader && scroller);
    const top = Math.max(0, tableHeader.y + tableHeader.height, scroller.y);
    const bottom = Math.min(
      tab.viewportSize()!.height,
      scroller.y + scroller.height,
    );
    const rowBoxes = await Promise.all(
      (await table.locator("tbody tr").all()).map((row) => row.boundingBox()),
    );
    const visibleRows = rowBoxes.filter(
      (box) => box && box.y >= top - 0.5 && box.y + box.height <= bottom + 0.5,
    ).length;
    assert.ok(
      visibleRows >= 8,
      `Expected at least 8 complete job rows in the workflow, saw ${visibleRows}`,
    );
    console.log(
      `Embedded job list shows ${visibleRows} complete rows at 1440 × 940.`,
    );
    if (values.screenshots) {
      await tab.screenshot({
        path: path.join(values.screenshots, "skills-first-inside-workflow.png"),
        animations: "disabled",
      });
    }
    const url = await tab
      .getByRole("link", { name: "Open full page" })
      .getAttribute("href");
    assert.ok(url);
    await tab.goto(origin + url);
    const save = async (file: string) => {
      if (values.screenshots) {
        await tab.evaluate("document.fonts.ready.then(() => undefined)");
        await tab.screenshot({ path: path.join(values.screenshots, file) });
      }
    };
    await expect(tab.getByText("The funnel", { exact: true })).toBeVisible();
    await save("desktop-analyst.png");
    await tab.getByRole("button", { name: "Story", exact: true }).click();
    await expect(
      tab.getByRole("heading", { name: degreeHeadline }),
    ).toBeVisible();
    await save("desktop-story.png");
    await tab.getByRole("button", { name: /^Occupational Licenses/ }).click();
    await tab.getByRole("button", { name: "Analyst", exact: true }).click();
    await expect(tab.locator("[data-row-id]").first()).toBeVisible();
    await tab.getByRole("button", { name: /^Legal Research/ }).click();
    await expect(tab.locator("[data-row-id]").first()).toBeVisible();
    await tab.locator("[data-row-id] button").first().click();
    await expect(tab.getByPlaceholder("Search within view…")).toBeVisible();
    await save("desktop-legal-drilldown.png");
    await tab.getByRole("button", { name: "All data", exact: true }).click();
    const firstWithEvidence = restored.rows.find(
      (row) => row.data.hasFindings === true,
    );
    assert.ok(firstWithEvidence);
    await tab
      .getByPlaceholder("Search within view…")
      .fill(String(firstWithEvidence.data.name));
    await tab
      .getByRole("cell", {
        name: String(firstWithEvidence.data.name),
        exact: true,
      })
      .first()
      .click();
    await tab
      .locator("summary", { hasText: "Legal findings · 1" })
      .first()
      .click();
    await expect(tab.locator("details[open]")).toContainText("Source");
    const evidenceBounds = await tab
      .locator("details[open] dd")
      .last()
      .boundingBox();
    assert.ok(
      evidenceBounds &&
        evidenceBounds.x >= 0 &&
        evidenceBounds.x + evidenceBounds.width <= 1440,
    );
    await save("desktop-legal-evidence.png");
    await tab.setViewportSize({ width: 390, height: 844 });
    await tab.getByRole("button", { name: "Open menu" }).click();
    await tab.getByRole("button", { name: /^Degree Requirements/ }).click();
    await expect(tab.locator("[data-row-id]").first()).toBeVisible();
    await save("mobile-analyst.png");
    await tab.locator('[data-row-id="deg_1"] button').first().click();
    await expect(
      tab
        .getByRole("cell", {
          name: String(restored.rows[0].data.name),
          exact: true,
        })
        .first(),
    ).toBeVisible();
    await expect(tab.locator("#analysis-details")).toBeHidden();
    const fourthRow = await tab.locator("tbody tr").nth(3).boundingBox();
    assert.ok(fourthRow && fourthRow.y + fourthRow.height <= 844);
    await save("mobile-job-list.png");
    await tab
      .getByRole("button", { name: "Show analysis", expanded: false })
      .click();
    await expect(tab.locator("#analysis-details")).toBeVisible();
    await tab.getByRole("button", { name: /Clear selection/ }).click();
    await tab.getByRole("button", { name: "Open menu" }).click();
    await save("mobile-menu.png");
    await tab.getByRole("button", { name: "Glossary", exact: true }).click();
    await expect(tab.getByPlaceholder("Search terms and fields")).toBeVisible();
    console.log(
      "Saved Idaho checkpoint verified in Chromium: 50 distinct jobs, 31 distinct title codes and 24/50 education research progress.",
    );
  }
  assert.deepEqual(errors, []);
  // A failed preload must not pin the shared hero and Story counts to a partial result.
  const recovering = await browser.newPage();
  const licenseRoute = "**/analysis-tree/occupational_license_analysis";
  await recovering.route(
    licenseRoute,
    (route) => route.fulfill({ status: 400, body: "preload failed" }),
    { times: 1 },
  );
  const failedPreload = recovering.waitForResponse(licenseRoute);
  await recovering.goto(origin + fixturePath + "/view");
  assert.equal((await failedPreload).status(), 400);
  await expect(recovering.locator("[data-row-id=deg_1]")).toBeVisible();
  await recovering
    .getByRole("button", { name: /^Occupational Licenses/ })
    .click();
  await expect(recovering.locator("[data-row-id=lic_2]")).toBeVisible();
  for (const view of ["Analyst", "Story"]) {
    await recovering.getByRole("button", { name: view, exact: true }).click();
    await expect(recovering.locator("h1")).toHaveText(
      "Of 1 job assessed, 0 require an occupational license.",
    );
  }
  await recovering.close();

  // The standalone page has no Lit parent to remount it on a new stage.
  const standalone = await browser.newPage();
  standalone.setDefaultTimeout(8000);
  // Exercise an editable step with just one constraint. Choosing All must
  // submit {} and keep the selected table, even when no fixed filters remain.
  await standalone.route(
    "**/analysis-tree/job_description_analysis",
    async (route) => {
      const response = await route.fetch();
      const tree = (await response.json()) as {
        root_steps: (Step & { display_filters: Step["filters"] })[];
      };
      const rootStep = tree.root_steps[0];
      rootStep.filters = rootStep.display_filters = {
        isDegreeAbsolutelyRequired: "TRUE",
      };
      rootStep.count = 1;
      rootStep.table_columns = [...rootStep.table_columns, "cscRevised"];
      await route.fulfill({ response, json: tree });
    },
    { times: 1 },
  );
  await standalone.goto(origin + fixturePath + "/view");
  await expect(standalone.locator("header")).toContainText(
    "2 job titles indexed",
  );
  await expect(standalone.locator("[data-row-id=deg_1]")).toBeVisible();
  await standalone.locator("[data-row-id=deg_1] button").first().click();
  await expect(
    standalone.getByRole("cell", { name: "Alpha", exact: true }),
  ).toBeVisible();
  await expect(
    standalone.getByRole("cell", { name: "Beta", exact: true }),
  ).toHaveCount(0);
  await standalone
    .getByRole("button", { name: "Show analysis", exact: true })
    .click();
  await standalone
    .locator("[data-row-id=deg_1]")
    .getByRole("button", { name: /a degree is absolutely required/ })
    .click();
  const sentence = standalone.locator("[data-row-id=deg_1]");
  await standalone.getByRole("button", { name: "None", exact: true }).click();
  await expect(
    sentence.getByRole("button", { name: /no values selected for/i }),
  ).toBeVisible();
  await expect(
    standalone.getByRole("cell", { name: "Alpha", exact: true }),
  ).toHaveCount(0);
  await standalone.getByRole("button", { name: "All", exact: true }).click();
  await expect(
    sentence.getByRole("button", {
      name: /a degree may or may not be required/,
    }),
  ).toBeVisible();
  await expect(
    standalone.getByRole("cell", { name: "Beta", exact: true }),
  ).toBeVisible();
  // Sorting by a column unique to one step must not hide the sort on the next step.
  await standalone.getByRole("button", { name: /^cscRevised/i }).click();
  await standalone.getByRole("button", { name: "Sort Z to A" }).click();
  await expect(
    standalone.locator("th").filter({ hasText: "cscRevised" }),
  ).toContainText("▼");
  const nextQuery = standalone.waitForRequest((request) => {
    if (
      !request.url().endsWith("/analyzer/query") ||
      request.method() !== "POST"
    )
      return false;
    const { columns } = request.postDataJSON();
    return Array.isArray(columns) && !columns.includes("cscRevised");
  });
  await standalone.locator("[data-row-id=deg_2] button").first().click();
  const nextParams = (await nextQuery).postDataJSON();
  assert.equal(nextParams.sort, "name");
  assert.equal(nextParams.sort_direction, "asc");
  await expect(
    standalone.locator("th").filter({ hasText: "Job Title" }),
  ).toContainText("▲");

  const publishFixture = async (jobs: YpWorkflowJson[]) => {
    const latest = stageChunks(jobs);
    const latestId = randomUUID();
    await writeFile(assets.path(1, latestId), latest.chunks[0]);
    const latestAsset = {
      ...r.stageOutputs!.analyze.assets[0],
      id: latestId,
      bytes: Buffer.byteLength(latest.chunks[0]),
      checksum: latest.checksum,
      stagePart: { runId: r.id, nodeId: "licenses", part: 0, parts: 1 },
    };
    r.stageOutputs!.licenses = {
      ...r.stageOutputs!.analyze,
      checksum: latest.checksum,
      assets: [latestAsset],
    };
    await store.transact(1, async (tx) => {
      await tx.put("asset", latestId, latestAsset);
      await tx.put("run", r.id, r);
    });
  };
  // The next stage has one confirmed negative and nine unanswered jobs.
  // Neither view may describe the whole population as having no requirement.
  await publishFixture([
    {
      ...first,
      degreeAnalysis: {
        degreeRequirementStatus: { isDegreeAbsolutelyRequired: false },
        professionalLicenseRequirement: { isLicenseRequired: false },
      },
    },
    ...Array.from({ length: 9 }, (_, index) => ({
      id: `pending-${index}`,
      uniqueId: `ID | ${200 + index} | Pending`,
      name: `Pending ${index}`,
      titleCode: String(200 + index),
      jurisdiction: first.jurisdiction,
      degreeAnalysis: {
        degreeRequirementStatus: { isDegreeAbsolutelyRequired: null },
        professionalLicenseRequirement: { isLicenseRequired: null },
      },
    })),
  ]);
  await standalone.evaluate(
    'document.dispatchEvent(new Event("visibilitychange"))',
  );
  await expect(standalone.locator("header")).toContainText("10 job titles", {
    timeout: 15000,
  });
  for (const view of ["Analyst", "Story"]) {
    await standalone.getByRole("button", { name: view, exact: true }).click();
    for (const [tabName, requirement] of [
      [/^Degree Requirements/, "a degree"],
      [/^Occupational Licenses/, "an occupational license"],
    ] as const) {
      await standalone.getByRole("button", { name: tabName }).click();
      await expect(standalone.locator("h1")).toHaveText(
        `Of 1 job assessed, 0 require ${requirement}.`,
      );
      await expect(
        standalone.getByText(
          "The requirement remains unresolved for 9 of 10 accessible jobs.",
        ),
      ).toBeVisible();
    }
  }
  await standalone
    .getByRole("button", { name: "Analyst", exact: true })
    .click();
  await standalone
    .getByRole("button", { name: /^Degree Requirements/ })
    .click();
  await standalone.locator("[data-row-id=deg_1] button").first().click();
  await expect(
    standalone.getByRole("cell", { name: "Alpha", exact: true }),
  ).toBeVisible();
  await expect(
    standalone.getByRole("cell", { name: "Beta", exact: true }),
  ).toHaveCount(0);
  await standalone.close();

  // Even unanimous trial results describe only the jobs in the selected run.
  await publishFixture(Array.from({ length: 5 }, (_, i) => ({
    ...first,
    id: "trial-" + i,
    name: "Trial " + i,
    uniqueId: "ID | trial-" + i,
    degreeAnalysis: {
      ...first.degreeAnalysis,
      educationRequirements: [{ type: "Bachelor's degree", isMandatory: true }],
      professionalLicenseRequirement: { isLicenseRequired: true, licenseType: "Teaching" },
    },
  })));
  const sample = await browser.newPage();
  await sample.goto(origin + fixturePath + "/view");
  for (const mode of ["Analyst", "Story"]) {
    await sample.getByRole("button", { name: mode, exact: true }).click();
    await sample.getByRole("button", { name: /^Degree Requirements/ }).click();
    await expect(sample.locator("h1")).toHaveText("All assessed jobs in this run require a degree.");
    await sample.getByRole("button", { name: /^Occupational Licenses/ }).click();
    await expect(sample.locator("h1")).toHaveText("All assessed jobs in this run require an occupational license.");
    await sample.getByRole("button", { name: /^Legal Research/ }).click();
    await expect(sample.locator("h1")).toHaveText(
      "All jobs with verified legal findings in this run require an occupational license.",
    );
    await expect(sample.getByText(/The job descriptions in this run specify an undergraduate degree requirement for 5 jobs/)).toBeVisible();
    await expect(sample.locator("body")).not.toContainText(/all idaho state jobs|across the full dataset/i);
  }
  await sample.close();

  // Imported or rejected findings can populate the table but do not support
  // a negative legal conclusion, even with a confirmed license decision.
  await publishFixture([
    { ...first, analysis: { ...first.analysis, research: {} } },
  ]);
  const legalCoverage = async () =>
    (
      (await records.analyzer(1, r.id, "status", {})) as {
        coverage: Record<string, number>;
      }
    ).coverage;
  const importedCoverage = await legalCoverage();
  assert.equal(importedCoverage.jobTitleLegal, 1);
  assert.equal(importedCoverage.verifiedLegalFinding, 0);
  assert.equal(importedCoverage.verifiedLegalNoLicense, 0);
  const unverified = await browser.newPage();
  await unverified.goto(origin + fixturePath + "/view");
  for (const mode of ["Analyst", "Story"]) {
    await unverified.getByRole("button", { name: mode, exact: true }).click();
    await unverified.getByRole("button", { name: /^Legal Research/ }).click();
    await expect(unverified.locator("h1")).toHaveText(
      "Legal research remains inconclusive.",
    );
    await expect(
      unverified.getByText(/None of the recorded legal findings/),
    ).toBeVisible();
  }
  await unverified.close();

  // A resolved comparison for another job with a mandatory degree cannot
  // establish whether a non-degree path hides a licensing barrier.
  await publishFixture(
    [true, false].map((required) => ({
      id: "licensed-" + required,
      name: "Licensed " + required,
      analysis: {
        mandatory: { status: "known", evidence: ["Qualifications"] },
      },
      uniqueId: "ID-" + required,
      jurisdiction: "Idaho, USA",
      degreeAnalysis: {
        degreeRequirementStatus: { isDegreeAbsolutelyRequired: required },
        professionalLicenseRequirement: {
          isLicenseRequired: true,
          licenseType: "Teaching",
        },
      },
      licenseComparisons: [
        {
          combinedManualAndResearch: required
            ? "High school"
            : "Could Not Determine",
        },
      ],
    })),
  );
  const uncertain = await browser.newPage();
  await uncertain.goto(origin + fixturePath + "/view");
  await uncertain
    .getByRole("button", { name: /^Occupational Licenses/ })
    .click();
  await expect(
    uncertain.getByText(/License evidence is inconclusive for all/),
  ).toBeVisible();
  await uncertain.close();
  const previousStage = await records.page(1, r.id, {});

  // These share a displayed ID only. The imported teaching comparison
  // cannot establish a degree prerequisite for the current nursing license.
  const nursing = {
    analysis: { mandatory: { status: "known", evidence: ["Qualifications"] } },
    jurisdiction: "Idaho, USA",
    degreeAnalysis: {
      degreeRequirementStatus: { isDegreeAbsolutelyRequired: false },
      professionalLicenseRequirement: {
        isLicenseRequired: true,
        licenseType: "Nursing",
      },
      educationRequirements: [
        { type: "Bachelor's degree", requirementStatus: "alternative" },
      ],
    },
  };
  const teaching = {
    licenseType: "Teaching",
    combinedManualAndResearch: "Explicit Bachelor's",
  };
  const literalName = "_Pay 100%!";
  await publishFixture([
    { ...nursing, id: "42", titleCode: "IT-0927", name: literalName, licenseComparisons: [teaching] },
    {
      ...nursing,
      id: "business",
      uniqueId: "42",
      name: "XPay 1000!",
      licenseComparisons: [
        teaching,
        {
          licenseType: "  NuRsInG  ",
          combinedManualAndResearch: "High school",
        },
      ],
    },
  ]);
  const namesakes = await records.page(1, r.id, {});
  assert.equal(namesakes.stage, previousStage.stage);
  assert.notEqual(namesakes.stageStamp, previousStage.stageStamp);
  assert.equal(namesakes.total, 2);
  assert.deepEqual(
    namesakes.rows.map((row) => row.identity),
    ["42", "42"],
  );
  for (const row of namesakes.rows) {
    const evidence = await records.detail(1, r.id, row.recordId, {});
    assert.equal(evidence.stageStamp, namesakes.stageStamp);
    assert.equal(evidence.record.identity, "42");
    assert.equal(evidence.related.length, row.recordId === "42" ? 1 : 2);
    assert.ok(
      evidence.related.every(
        (child) =>
          child.parentRecordId === row.recordId && child.identity === "42",
      ),
    );
  }
  const selectedJobs = async (params: Record<string, unknown>) =>
    (await records.analyzer(1, r.id, "query", {
      dedupe: true,
      columns: ["name", "licenseDegreeStatus", "licenseDegreeBand"],
      ...params,
    })) as {
      total: number;
      rows: {
        name: string;
        uniqueId: string;
        isLicenseRequired: string | null;
        isDegreeAbsolutelyRequired: string | null;
        licenseDegreeStatus: string;
        licenseDegreeBand: string | null;
      }[];
    };
  for (const [params, expected] of [
    [{ aggregation: "count_unique", aggregation_column: "uniqueId" }, 2],
    [
      { aggregation: "group_by", group_by: "uniqueId" },
      [
        { uniqueId: "42", count: 1 },
        { uniqueId: "42", count: 1 },
      ],
    ],
  ] as const) {
    const result = (await records.analyzer(1, r.id, "query", params)) as {
      aggregation_result: unknown;
    };
    assert.deepEqual(result.aggregation_result, expected);
  }
  const selections = await selectedJobs({});
  assert.equal(selections.total, 2);
  assert.deepEqual(
    selections.rows.map((row) => [
      row.name,
      row.uniqueId,
      row.licenseDegreeStatus,
      row.licenseDegreeBand,
    ]),
    [
      ["XPay 1000!", "42", "not_required", null],
      [literalName, "42", "unresolved", null],
    ],
  );
  assert.equal(
    (await selectedJobs({ filters: { _cohort: "legal_total_mandated" } }))
      .total,
    0,
  );
  for (const condition of [
    { contains: "100%" },
    { contains: "_" },
    { starts_with: "_paY" },
    { ends_with: "%!" },
    { not_contains: "1000" },
  ]) {
    const results = await selectedJobs({ filters: { name: condition } });
    assert.deepEqual(
      results.rows.map((row) => row.name),
      [literalName],
    );
  }
  for (const free_text of ["_", "100%", "%!", literalName, "it-0927"]) {
    const results = await selectedJobs({ free_text });
    assert.deepEqual(
      results.rows.map((row) => row.name),
      [literalName],
    );
  }
  const alternatives = await browser.newPage();
  await alternatives.goto(origin + fixturePath + "/view");
  await alternatives
    .getByRole("button", { name: /^Occupational Licenses/ })
    .click();
  await expect(
    alternatives.getByText(/0 of 1 assessed have a degree prerequisite/),
  ).toBeVisible();
  await expect(
    alternatives.getByText(/How often does the license require a degree/),
  ).toBeVisible();
  await alternatives
    .getByRole("button", { name: "Story", exact: true })
    .click();
  await expect(
    alternatives.getByText(/How often does the license require a degree/),
  ).toBeVisible();
  await expect(alternatives.getByText(/doesn't mention a degree/)).toHaveCount(
    0,
  );
  await alternatives.close();

  // An unidentified license cannot inherit a typed prerequisite. Keep
  // legacy comparisons that do not identify a license type usable.
  await publishFixture(
    [null, "  ", null].map((licenseType, index) => ({
      ...nursing,
      id: "unidentified-" + index,
      name: "Unidentified " + index,
      degreeAnalysis: {
        ...nursing.degreeAnalysis,
        professionalLicenseRequirement: {
          isLicenseRequired: true,
          licenseType,
        },
      },
      licenseComparisons: [
        index === 2
          ? { combinedManualAndResearch: teaching.combinedManualAndResearch }
          : teaching,
      ],
    })),
  );
  assert.deepEqual(
    (await selectedJobs({})).rows.map((row) => [
      row.name,
      row.licenseDegreeStatus,
      row.licenseDegreeBand,
    ]),
    [
      ["Unidentified 0", "unresolved", null],
      ["Unidentified 1", "unresolved", null],
      ["Unidentified 2", "required", "undergraduate"],
    ],
  );
  assert.deepEqual(
    (await selectedJobs({ filters: { _cohort: "lic_3" } })).rows.map(
      (row) => row.name,
    ),
    ["Unidentified 2"],
  );
  const importedEvidence = await records.detail(1, r.id, "unidentified-0", {});
  assert.equal(importedEvidence.related[0].data.licenseType, "Teaching");

  // Repeated numeric IDs share a group, while the string and fallback are separate.
  await publishFixture([
    { id: "n1", uniqueId: 42, citations: [{ quote: "one" }] },
    { id: "n2", uniqueId: 42, citations: [{ quote: "two" }] },
    { id: "text", uniqueId: "42" },
    { id: "42" },
  ]);
  const indexedOnly = await browser.newPage();
  await indexedOnly.goto(origin + fixturePath + "/view");
  await expect(indexedOnly.locator("header")).toContainText(
    "3 job titles indexed",
  );
  await expect(indexedOnly.locator("h1")).toHaveText(
    "College-degree requirements remain undetermined.",
  );
  await indexedOnly.close();
  const numeric = await records.page(1, r.id, {});
  assert.equal(numeric.total, 3);
  assert.equal(
    numeric.facets.find((f) => f.field === "degreeRequired")?.count,
    3,
  );
  const household = await records.detail(1, r.id, "n1", {});
  assert.equal(household.record.identity, "42");
  assert.deepEqual(
    household.related
      .map((item) => item.parentRecordId ?? item.recordId)
      .sort(),
    ["n1", "n2", "n2"],
  );

  // An unknown assessment supports neither licensing cohort, even alongside
  // a reviewed statute. The separate job-description count remains available.
  const assessedJob = (
    id: string,
    name: string,
    license: boolean,
    degree: boolean,
    status = "known",
  ) => ({
    ...first,
    id,
    uniqueId: name,
    name,
    analysis: { ...first.analysis, licenses: { status } },
    degreeAnalysis: {
      ...first.degreeAnalysis,
      degreeRequirementStatus: { isDegreeAbsolutelyRequired: degree },
      professionalLicenseRequirement: {
        isLicenseRequired: license,
        licenseType: "Nursing",
      },
    },
  });
  await publishFixture([
    assessedJob("unknown-yes", "Unverified A", true, true, "unknown"),
    assessedJob("unknown-no", "Unverified B", false, true, "unknown"),
  ]);
  const checkStep = async (area: string, id: string, count: number) => {
    const result = (await records.analyzer(1, r.id, "tree", area)) as {
      root_steps: Step[];
    };
    const queue = [...result.root_steps];
    while (queue.length) {
      const step = queue.pop()!;
      if (step.id === id) {
        assert.equal(step.count, count, id);
        assert.equal(
          (await selectedJobs({ filters: step.filters })).total,
          count,
          id,
        );
        return;
      }
      queue.push(...step.children);
    }
    assert.fail("Missing step " + id);
  };
  await checkStep("legal_research_analysis", "legal_sum_nolic", 0);
  await checkStep("occupational_license_analysis", "lic_3", 2);
  const unknownLicense = await browser.newPage();
  await unknownLicense.goto(origin + fixturePath + "/view");
  await unknownLicense
    .getByRole("button", { name: /^Occupational Licenses/ })
    .click();
  await expect(unknownLicense.locator("h1")).toHaveText(
    "No confirmed occupational license assessments yet.",
  );
  const undecided = await legalCoverage();
  assert.equal(undecided.verifiedLegalFinding, 2);
  assert.equal(undecided.verifiedLegalWithLicenseDecision, 0);
  await unknownLicense.getByRole("button", { name: /^Legal Research/ }).click();
  await expect(unknownLicense.locator("h1")).toHaveText(
    "Occupational license status remains unresolved.",
  );
  await unknownLicense
    .getByRole("button", { name: "All data", exact: true })
    .click();
  for (const [source, value] of [
    ["unknown-yes", "Yes"],
    ["unknown-no", "No"],
  ]) {
    await unknownLicense
      .getByRole("cell", { name: source, exact: true })
      .click();
    await expect(
      unknownLicense.locator('dt:has-text("Unverified License Answer") + dd'),
    ).toHaveText(value);
  }
  await unknownLicense.close();

  // Two confirmed mandatory answers disagree on the level. A different
  // mandatory job has a proposed level without a supported extraction.
  const degreeJob = (
    id: string,
    name: string,
    type: string,
    status = "known",
  ) => {
    const job = assessedJob(id, name, false, true);
    return {
      ...job,
      analysis: { ...job.analysis, degrees: { status } },
      degreeAnalysis: {
        ...job.degreeAnalysis,
        educationRequirements: [
          { type, isMandatory: true, evidenceQuote: "Qualifications" },
        ],
      },
    };
  };
  await publishFixture([
    degreeJob("ug", "Different levels", "Bachelor's degree"),
    degreeJob("grad", "Different levels", "Master's degree"),
    degreeJob("proposal", "Unverified level", "Bachelor's degree", "unknown"),
    degreeJob("verified", "Verified level", "Bachelor's degree"),
    {
      ...degreeJob("failed", "Verified level", "Master's degree"),
      errors: ["failed"],
    },
  ]);
  await checkStep("job_description_analysis", "deg_2", 3);
  await checkStep("job_description_analysis", "deg_2a", 1);
  await checkStep("job_description_analysis", "deg_2b", 0);
  await checkStep("legal_research_analysis", "legal_jd", 1);
  const levelRows = (dedupe: true | "source") =>
    records.analyzer(1, r.id, "query", {
      columns: ["mandatoryDegreeLevel"],
      dedupe,
      filters: { name: "Different levels" },
    }) as Promise<{ rows: { mandatoryDegreeLevel: string | null }[] }>;
  assert.deepEqual(
    (await levelRows(true)).rows.map((r) => r.mandatoryDegreeLevel),
    [null],
  );
  assert.deepEqual(
    (await levelRows("source")).rows.map((r) => r.mandatoryDegreeLevel).sort(),
    ["Bachelor's degree", "Master's degree"],
  );

  const bachelor = { combinedManualAndResearch: "Explicit Bachelor's" };
  const conflict = (id: string, decision: boolean) => ({
    ...assessedJob(id, "Conflict", decision, decision),
    licenseComparisons: [bachelor, bachelor, bachelor],
  });
  await publishFixture([
    conflict("conflict-yes", true),
    conflict("conflict-no", false),
    assessedJob("degree-yes", "Degree conflict", true, true),
    assessedJob("degree-no", "Degree conflict", true, false),
    ...["Explicit Bachelor's", "High school"].map(
      (combinedManualAndResearch, index) => ({
        ...assessedJob("review-" + index, "Review " + index, true, true),
        licenseComparisons: [
          { combinedManualAndResearch },
          { combinedManualAndResearch, requiresManualReview: true },
        ],
      }),
    ),
    {
      ...assessedJob("success", "Successful", true, true),
      licenseComparisons: [bachelor],
    },
    {
      ...assessedJob("failure", "Successful", false, false),
      errors: ["rewrite failed"],
    },
  ]);
  await checkStep("occupational_license_analysis", "lic_2a", 3);
  await checkStep("occupational_license_analysis", "lic_2b", 0);
  await checkStep("occupational_license_analysis", "lic_2a_unresolved", 2);
  await checkStep("legal_research_analysis", "legal_sum_nolic", 0);
  await checkStep("legal_research_analysis", "legal_lic_ug_total", 1);
  const conflicts = await selectedJobs({
    filters: { name: "Conflict" },
    columns: "all",
  });
  assert.equal(conflicts.total, 1);
  assert.equal(conflicts.rows[0].isLicenseRequired, null);
  assert.equal(conflicts.rows[0].isDegreeAbsolutelyRequired, null);
  const bySource = await selectedJobs({
    dedupe: "source",
    filters: { name: "Conflict" },
    columns: "all",
  });
  assert.deepEqual(
    bySource.rows
      .map((row) => [
        row.isLicenseRequired,
        row.isDegreeAbsolutelyRequired,
        row.licenseDegreeBand,
      ])
      .sort(),
    [
      ["FALSE", "FALSE", null],
      ["TRUE", "TRUE", null],
    ],
  );
  // Two sources, three comparisons and two findings per source.
  for (const [dedupe, count] of [
    [true, 1],
    ["source", 2],
    [false, 12],
  ] as const) {
    const grouped = (await records.analyzer(1, r.id, "query", {
      aggregation: "group_by",
      group_by: "name",
      filters: { name: "Conflict" },
      dedupe,
    })) as { aggregation_result: unknown };
    assert.deepEqual(grouped.aggregation_result, [{ name: "Conflict", count }]);
    const totals = await records.analyzer(1, r.id, "query", {
      aggregation: "count",
      filters: { name: "Conflict" },
      dedupe,
    });
    assert.deepEqual(totals, {
      status: "ok",
      aggregation_result: count,
      row_count: 12,
      unique_titles: 1,
    });
  }

  const passages = [
    "Preferred qualifications:",
    "  Master's degree | equivalent.",
  ];
  const nj = (name: string) => ({
    id: "source-" + name,
    name,
    uniqueId: "NJ | " + name,
    jurisdiction: "New Jersey, USA",
  });
  const occupational = { isLicenseRequired: true, licenseType: "Teaching" };
  await publishFixture([
    {
      ...nj("Preference"),
      titleCode: "IT-LEVEL-2",
      text: [passages[0], "Experience teaching.", passages[1]].join("\n"),
      analysis: {
        desirable: {
          evidence: passages,
          findings: { isDegreeDesirable: true },
        },
      },
      degreeAnalysis: { degreeRequirementStatus: { isDegreeDesirable: true } },
    },
    {
      ...nj("Conflicting"),
      degreeAnalysis: { professionalLicenseRequirement: occupational },
      licenseComparisons: [
        {
          combinedManualAndResearch: "Explicit Bachelor's",
          requiresManualReview: true,
        },
        {
          combinedManualAndResearch: "High school",
          requiresManualReview: false,
        },
      ],
    },
    {
      ...nj("Reclassified"),
      degreeAnalysis: { professionalLicenseRequirement: occupational },
      licenseComparisons: [
        {
          researchEducationRequirement: "Explicit Bachelor's",
          combinedManualAndResearch: "High school",
          requiresManualReview: false,
        },
      ],
    },
    {
      ...nj("Unfinished"),
      errors: ["Rewrite failed"],
      degreeAnalysis: {
        professionalLicenseRequirement: { isLicenseRequired: false },
        deepResearchResults: [
          { ...evidence, degreeRequirementType: "Explicit Bachelor's" },
        ],
      },
    },
    {
      ...nj("Pending"),
      degreeAnalysis: { professionalLicenseRequirement: occupational },
      licenseComparisons: [
        {
          researchEducationRequirement: "Explicit Bachelor's",
          combinedManualAndResearch: "High school",
          requiresManualReview: true,
        },
      ],
    },
  ]);
  const trial = await browser.newPage();
  trial.setDefaultTimeout(8000);
  await trial.goto(origin + fixturePath + "/view");
  await expect(trial.locator("header")).toContainText("5 job titles indexed");
  await expect(trial.locator("[data-row-id=deg_1]")).toContainText(
    "excluding 1 with processing errors",
  );
  await expect(trial.locator("[data-row-id=deg_1]")).not.toContainText(
    /404|fetch errors/i,
  );
  await trial.getByRole("button", { name: /^Legal Research/ }).click();
  const legal = (await fetch(
    origin + fixturePath + "/analysis-tree/legal_research_analysis",
  ).then((r) => r.json())) as {
    root_steps: (Step & {
      report_count: number | null;
      reconciliation_delta: number | null;
    })[];
  };
  const live = new Map(legal.root_steps.map((step) => [step.id, step]));
  assert.equal(live.get("legal_reclassified")!.count, 1);
  const noFindings = trial.locator("[data-row-id=legal_jd_nostat]");
  await expect(noFindings).toContainText("have no recorded legal findings");
  await expect(noFindings).not.toContainText(/%|NaN/);
  assert.equal(live.get("legal_total_mandated")!.report_count, 329);
  for (const key of [
    "legal_u",
    "legal_ex",
    "legal_sum_nolic",
    "legal_total_mandated",
  ]) {
    assert.equal(live.get(key)!.count, 0, key);
    assert.equal(live.get(key)!.reconciliation_delta, null);
  }
  await expect(
    trial.locator("[data-row-id=legal_total_mandated]"),
  ).toContainText("Historical comparison · 329 jobs");
  await expect(trial.getByText(/reconciled =/)).toHaveCount(0);
  await trial
    .locator("[data-row-id=legal_reclassified] button")
    .first()
    .click();
  await expect(
    trial.getByRole("cell", { name: "Reclassified", exact: true }),
  ).toBeVisible();
  await expect(trial.locator("tbody tr")).toHaveCount(1);
  await trial.getByRole("button", { name: "All data", exact: true }).click();
  const failed = trial.locator("tbody tr").filter({ hasText: "Unfinished" });
  await expect(failed.getByText("Failed", { exact: true })).toBeVisible();
  await failed.getByText("Failed", { exact: true }).click();
  await expect(
    trial.getByText("Rewrite failed", { exact: true }),
  ).toBeVisible();
  await trial.getByRole("cell", { name: "Preference", exact: true }).click();
  await expect(trial.locator("dd blockquote")).toHaveCount(2);
  assert.deepEqual(
    await trial.locator("dd blockquote").allTextContents(),
    passages,
  );
  await trial.getByRole("cell", { name: "Conflicting", exact: true }).click();
  for (const [index, requirement, review] of [
    [1, "Explicit Bachelor's", "Yes"],
    [2, "High school", "No"],
  ] as const) {
    const details = trial.locator("details").filter({
      has: trial.locator("summary", {
        hasText: "License comparisons · " + index,
      }),
    });
    await details.locator("summary").click();
    await expect(
      details.locator('dt:has-text("Reconciled education requirement") + dd'),
    ).toHaveText(requirement);
    await expect(
      details.locator('dt:has-text("Manual review required") + dd'),
    ).toHaveText(review);
  }
  await trial.close();
  delete r.stageOutputs!.licenses;
  await store.transact(1, (tx) => tx.put("run", r.id, r));
  await records.synchronize(1, r.id);
  // Exercise older and incomplete review data in the isolated fixture index.
  const degreeStatus = async () => {
    const response = await fetch(origin + fixturePath + "/status");
    assert.equal(response.status, 200);
    const status = (await response.json()) as {
      noMandatoryDegreeIdentified: boolean;
    };
    return status.noMandatoryDegreeIdentified;
  };
  assert.equal(await degreeStatus(), false); // The fixture includes a required degree.
  await db.query(
    `UPDATE yp_live_workflow_records SET data = data - 'isDegreeAbsolutelyRequired'
    WHERE "groupId" = 1 AND "runId" = $1 AND "recordType" = 'job'`,
    { bind: [r.id] },
  );
  assert.equal(await degreeStatus(), false); // Blank fields without a review cannot support the headline.
  // Projected strings can fit the scalar limit while their escaped JSON
  // would exceed the remaining request budget for the next facet.
  const escaped = '"'.repeat(480);
  const activeFilters = {
    degreeRequired: escaped,
    licenseRequired: escaped,
    hasFindings: escaped,
    occupationalLicense: escaped,
  };
  await db.query(
    `UPDATE yp_live_workflow_records SET data = data || $2::jsonb
     WHERE "groupId" = 1 AND "runId" = $1 AND "recordId" = 'row-a'`,
    {
      bind: [
        r.id,
        JSON.stringify({
          ...activeFilters,
          maximumDegree: "m".repeat(501),
          educationStatus: escaped,
          isDegreeDesirable: true,
        }),
      ],
    },
  );
  const allFacets = (await records.page(1, r.id, {})).facets;
  assert.equal(
    allFacets.some((f) => f.value === "m".repeat(501)),
    false,
  );
  assert.ok(
    allFacets.some((f) => f.field === "educationStatus" && f.value === escaped),
  );
  const constrained = (
    await records.page(1, r.id, { filters: JSON.stringify(activeFilters) })
  ).facets;
  assert.ok(
    constrained.some(
      (f) => f.field === "isDegreeDesirable" && f.value === true,
    ),
  );
  assert.equal(
    constrained.some((f) => f.field === "educationStatus"),
    false,
  );
  for (const f of constrained) {
    const filters = JSON.stringify({ ...activeFilters, [f.field]: f.value });
    assert.equal((await records.page(1, r.id, { filters })).total, 1);
  }
  // Publish a different stage between projection and replacement. The
  // workspace must be writable during preparation and during the first
  // read after publication. NOWAIT turns a lock regression into a failure.
  await publishFixture([{ id: "superseded", name: "Superseded" }]);
  const assertWorkspaceFree = () =>
    db!.query(
      'SELECT 1 FROM yp_live_workflow_workspaces WHERE "groupId"=1 FOR UPDATE NOWAIT',
    );
  let advanced = false,
    checkedReader = false,
    publications = 0;
  db.addHook(
    "afterQuery",
    "stage-during-projection",
    async (_options, query) => {
      const sql = (query as { sql?: string }).sql ?? "";
      if (!advanced && sql.includes("INSERT INTO pending_workflow_records")) {
        advanced = true;
        await assertWorkspaceFree();
        await publishFixture([
          {
            id: "latest",
            name: "Latest",
            uniqueId: "ID | latest",
            errors: ["Model validation failed"],
          },
        ]);
      } else if (sql.includes("INSERT INTO yp_live_workflow_records")) {
        publications++;
      } else if (sql.includes("count(DISTINCT identity)::int total")) {
        checkedReader = true;
        await assertWorkspaceFree();
      }
    },
  );
  try {
    const refreshed = await records.page(1, r.id, {});
    assert.equal(advanced, true);
    assert.equal(checkedReader, true);
    assert.equal(
      publications,
      1,
      "superseded projection must not be published",
    );
    assert.deepEqual(
      refreshed.rows.map((row) => row.recordId),
      ["latest"],
    );
  } finally {
    db.removeHook("afterQuery", "stage-during-projection");
  }

  const allFailed = await browser.newPage();
  await allFailed.goto(origin + fixturePath + "/view");
  await expect(allFailed.locator("[data-row-id=deg_2]")).toContainText(
    "mandatory college or graduate degree requirements",
  );
  await allFailed
    .getByRole("button", { name: /^Occupational Licenses/ })
    .click();
  for (const [step, label] of [
    ["lic_2", "confirmed occupational license requirement"],
    ["lic_3", "jobs effectively requiring a higher education degree"],
  ]) {
    const metric = allFailed.locator("[data-row-id=" + step + "]");
    await expect(metric).toContainText(label);
    await expect(metric).not.toContainText(/%|NaN/);
  }
  await allFailed.close();
  delete r.stageOutputs!.licenses;
  await store.transact(1, (tx) => tx.put("run", r.id, r));
  await records.synchronize(1, r.id);

  // Force a rebuild and interleave asset deletion after it starts. The
  // indexer must wait for the workspace before locking the stage asset.
  await store.transact(1, async (tx) => {
    const cursor = await tx.get<Record<string, unknown>>("record-index", r.id);
    await tx.put("record-index", r.id, { ...cursor, stamp: "force-rebuild" });
  });
  let rebuild!: Promise<string | null>;
  await store.transact(1, async (tx) => {
    rebuild = records.synchronize(1, r.id);
    await expect
      .poll(async () => {
        const [waiting] = await db!.query(
          "SELECT 1 FROM pg_locks WHERE locktype='transactionid' AND NOT granted",
        );
        return waiting.length;
      })
      .toBeGreaterThan(0);
    await tx.remove("asset", id);
  });
  assert.equal(await rebuild, null);
  assert.equal(
    await store.transact(1, (tx) => tx.get("record-index", r.id)),
    undefined,
  );
  assert.equal((await records.page(1, r.id, {})).stage, null);
  assert.equal(await degreeStatus(), false);
  console.log(
    "Package view passed fresh and upgrade migrations, concurrent indexing, filters, rollback, group isolation, detail and browser drill-down.",
  );
} finally {
  await browser?.close();
  controller?.close();
  server?.closeAllConnections();
  if (server)
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  await db?.close();
  if (started) pg("pg_ctl", ["-D", cluster, "-m", "fast", "-w", "stop"]);
  await rm(root, { recursive: true, force: true });
}
