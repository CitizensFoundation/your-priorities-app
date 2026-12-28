import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse } from "csv-parse/sync";
import { workflowTrialSocketTimeoutMs } from "../runner/modelLimits.js";
import {
  idahoHeaders,
  idahoSelection,
  prepareIdahoData,
  sha256,
  idahoText,
} from "./manual/idahoData.js";
import {
  expectedIdahoResultFields,
  idahoTrialTurnTimeoutMs,
  verifyIdahoActions,
  verifyIdahoResults,
} from "./manual/interactiveBrowserIdaho.js";
import { allAnalysisNames } from "./manual/verification.js";
import { partnerStageCoverage } from "./manual/idahoPartner.js";
import {
  idahoCosts,
  idahoQuality,
  workbookTextParts,
  informationalIdahoProjection,
  writeIdahoWorkbook,
} from "./manual/idahoReport.js";
import ExcelJS from "exceljs";
import { ManualCodexUsage } from "./manual/codexUsage.js";
import { resolveManualConfig } from "./manual/environment.js";
import { fixture as workflowFixture } from "./memoryStore.js";
import { stableRequestId } from "../runner/socketClient.js";
import type { UsageReservation } from "../budget.js";
import { fingerprint } from "../schemas.js";
import type { BrowserObservation } from "./manual/interactiveBrowser.js";
import {
  boundedIdahoFirecrawl,
  idahoMaximumFirecrawlRequests,
  verifyIdahoResearch,
} from "./manual/idahoResearch.js";

test("the Idaho trial turn leaves time for the assistant around a full trial request", () => {
  assert.ok(idahoTrialTurnTimeoutMs > workflowTrialSocketTimeoutMs);
});

test("Idaho browser checks distinguish unverified proposals, unknowns and supported decisions", () => {
  const row = {
    degreeAnalysis: {
      degreeRequirementStatus: {
        isDegreeMandatory: true,
        hasAlternativeQualifications: false,
        isDegreeDesirable: null,
      },
      professionalLicenseRequirement: { isLicenseRequired: false },
    },
    readingLevelGradeAnalysis: { readingLevelMatchesDegreeRequirement: true },
  };
  const unverified = { status: "unknown" };
  const fields = new Map(
    expectedIdahoResultFields({
      ...row,
      analysis: {
        mandatory: unverified,
        desirable: unverified,
        licenses: unverified,
      },
    }),
  );
  assert.equal(fields.get("Degree mandatory"), "Unverified (proposed Yes)");
  assert.equal(
    fields.get("Alternative qualifications"),
    "Unverified (proposed No)",
  );
  assert.equal(fields.get("Degree desirable"), "Unknown");
  assert.equal(fields.get("License required"), "Unverified (proposed No)");
  assert.equal(fields.get("Reading level matches education"), "Yes");
  const known = new Map(
    expectedIdahoResultFields({
      ...row,
      analysis: { licenses: { status: "known" } },
    }),
  );
  assert.equal(known.get("License required"), "No");
  assert.equal(known.get("Degree mandatory"), "Yes");
  const preference = new Map(
    expectedIdahoResultFields({
      ...row,
      degreeAnalysis: {
        ...row.degreeAnalysis,
        degreeRequirementStatus: {
          isDegreeMandatory: false,
          isDegreeDesirable: true,
        },
      },
      analysis: { mandatory: { status: "known" }, desirable: unverified },
    }),
  );
  assert.equal(preference.get("Degree desirable"), "Unverified (proposed Yes)");
  assert.equal(preference.get("Degree mandatory"), "No");
});

const fixture = () => {
  const rows = Array.from({ length: 101 }, (_, index) =>
    Object.fromEntries(
      idahoHeaders.map((header) => [
        header,
        header === "Class Code"
          ? String(index + 1).padStart(4, "0")
          : header === "Class Title"
            ? `Idaho job ${index + 1}`
            : header === "Summary"
              ? 'Line one, "quoted"\r\nLine two — résumé'
              : header === "Qualifications"
                ? "=Untrusted source text, kept verbatim"
                : "",
      ]),
    ),
  );
  const cell = (value: string) => `"${value.replaceAll('"', '""')}"`;
  const csv =
    "\uFEFF" +
    [idahoHeaders, ...rows.map((row) => idahoHeaders.map((key) => row[key]))]
      .map((row) => row.map(cell).join(","))
      .join("\r\n");
  return { rows, csv };
};

test("Idaho research evidence must belong to the same run, record and agent; incomplete sources cannot become known", async () => {
  const { run } = await workflowFixture();
  const source = {
    url: "https://example.gov/idaho",
    markdown: "An Idaho license is required.",
  };
  const citation = { url: source.url, quote: source.markdown };
  const stage = {
    status: "known",
    sources: [
      {
        url: source.url,
        jurisdictionMatches: true,
        authority: "statute",
        truncated: false,
        extraction: { status: "known", gaps: [] },
      },
    ],
    citations: [citation],
    gaps: [],
    conflicts: [],
    review: {
      supported: true,
      jurisdictionCorrect: true,
      conflictsResolved: true,
      issues: [],
    },
  };
  const records = [
    {
      id: "job-1",
      name: "Idaho job",
      analysis: {
        research: {
          licenses: structuredClone(stage),
          education: structuredClone(stage),
        },
      },
      degreeAnalysis: {
        deepResearchResults: [
          { sourceUrl: source.url, evidenceQuote: source.markdown },
        ],
      },
    },
  ];
  const usage: UsageReservation[] = ["licenses", "education"].map((nodeId) => ({
    id: nodeId,
    runId: run.id,
    nodeId,
    recordId: "job-1",
    description: "firecrawl:search",
    status: "settled",
    maximumMicros: 10000,
    actualMicros: 2000,
    fingerprint: nodeId,
    createdAt: new Date().toISOString(),
    creditUsage: {
      provider: "firecrawl",
      bindingId: "firecrawl",
      operation: "search",
      maximumCredits: 10,
      actualCredits: 2,
      creditMicros: 1000,
    },
    result: { pages: [source], binding: "firecrawl", creditsUsed: 2 },
  }));
  assert.equal(verifyIdahoResearch(records, usage, run.id).quotesVerified, 2);
  assert.equal(verifyIdahoResearch(records, usage, run.id).passed, true);
  assert.equal(verifyIdahoResearch(records, usage, "other-run").passed, false);
  assert.equal(
    verifyIdahoResearch(
      records,
      usage.map((entry) => ({ ...entry, recordId: "other-job" })),
      run.id,
    ).passed,
    false,
  );
  assert.equal(
    verifyIdahoResearch(
      records,
      usage.map((entry) => ({ ...entry, nodeId: "other-agent" })),
      run.id,
    ).passed,
    false,
  );
  records[0].analysis.research.licenses.sources[0].truncated = true;
  assert.equal(verifyIdahoResearch(records, usage, run.id).passed, false);
  records[0].analysis.research.licenses.sources[0].truncated = false;
  records[0].analysis.research.licenses.sources[0].extraction.status =
    "unknown";
  assert.equal(verifyIdahoResearch(records, usage, run.id).passed, false);
  records[0].analysis.research.licenses.status = "unknown";
  assert.equal(verifyIdahoResearch(records, usage, run.id).passed, true);
  const quality = idahoQuality(records);
  assert.equal(quality.researchChecks, 2);
  assert.equal(quality.unresolvedResearchChecks, 1);
  assert.equal(quality.recordsWithResearchGaps, 1);

  const scrapeIdentity = (jobId: string, sourceRequestId: string) => {
    const id = stableRequestId(`${run.id}:licenses:${jobId}:document:0`);
    return {
      id,
      fingerprint: fingerprint({
        id,
        runId: run.id,
        nodeId: "licenses",
        recordId: "job-1",
        binding: "firecrawl",
        operation: "scrape",
        input: { url: source.url, sourceRequestId, maxPages: 10, maxChars: 1000 },
        bindingConfig: {
          id: "firecrawl", kind: "firecrawl", label: "Idaho web research",
          resourceId: "web", writeEnabled: false,
          settings: { creditMicros: 1000, maxCreditsPerRequest: 10 },
        },
      }),
    };
  };
  const receipt: UsageReservation = {
    ...usage[0],
    ...scrapeIdentity("job-1", usage[0].id),
    status: "unknown",
    description: "firecrawl:scrape",
    creditUsage: { ...usage[0].creditUsage!, operation: "scrape" },
    evidenceGap: "supplemental_document_bad_gateway",
    result: undefined,
  };
  // Frozen packages see a timeout for a 502. The receipt still records the 502.
  const coverage = {
    requestId: receipt.id,
    sourceRequestId: usage[0].id,
    url: source.url,
    evidenceGap: "supplemental_document_timeout",
    recoveryReason: "supplemental_document_bad_gateway",
  };
  Object.assign(records[0].analysis.research.licenses.sources[0], {
    truncated: true, coverage,
  });
  const limits = { maxDocumentChars: 1000, maxDocumentPages: 10 };
  Object.assign(records[0].analysis.research.licenses, { limits });
  const verify = () => verifyIdahoResearch(records, [...usage, receipt], run.id);
  assert.deepEqual(verify().issues, []);
  coverage.recoveryReason = "supplemental_document_timeout";
  assert.equal(verify().passed, false);
  coverage.recoveryReason = "supplemental_document_bad_gateway";
  receipt.creditUsage!.bindingId = "wrong-binding";
  assert.equal(verify().passed, false);
  receipt.creditUsage!.bindingId = "firecrawl";
  coverage.sourceRequestId = usage[1].id;
  assert.equal(verify().passed, false);
  coverage.sourceRequestId = usage[0].id;
  receipt.evidenceGap = "supplemental_document_http_500";
  coverage.recoveryReason = coverage.evidenceGap = receipt.evidenceGap;
  assert.equal(verify().passed, false);
  Object.assign(coverage, { statusCode: 500, textSource: "earlier-search" });
  assert.equal(verify().passed, true);
  // Siblings are billed to one parent. Each level still owns its own document
  // request, even when it cites the very same URL as the other level.
  const siblingsUsage = [usage[1]];
  const siblings = ["junior", "senior"].map((level) => {
    const id = `job-1:${level}`;
    const searchId = stableRequestId(`${run.id}:licenses:${id}:search:0:0`);
    const quote = `License required for ${level} applicants.`;
    const scrape = { ...receipt, ...scrapeIdentity(id, searchId) };
    siblingsUsage.push({
      ...usage[0],
      id: searchId,
      result: { binding: "firecrawl", pages: [{ url: source.url, markdown: quote }], creditsUsed: 2 },
    }, scrape);
    const job = { ...structuredClone(records[0]), id, parentId: "job-1" };
    const licenses = job.analysis.research.licenses;
    licenses.citations[0].quote = quote;
    Object.assign(licenses.sources[0], {
      coverage: { ...coverage, requestId: scrape.id, sourceRequestId: searchId },
    });
    return job;
  });
  const verifyLevels = () => verifyIdahoResearch(siblings, siblingsUsage, run.id);
  assert.deepEqual(verifyLevels().issues, []);
  const [junior, senior] = siblings.map((job) => job.analysis.research);
  [junior.licenses, senior.licenses] = [senior.licenses, junior.licenses];
  const swapped = verifyLevels();
  assert.equal(swapped.passed, false, "a sibling's scrape cannot verify this level");
  assert.equal(swapped.quotesVerified, 2, "only the two education citations remain");
  Object.assign(coverage, {
    evidenceGap: "supplemental_document_timeout",
    recoveryReason: undefined,
  });
  assert.equal(verify().passed, true);
  const licenses = partnerStageCoverage(run, records).find(
    (stage) => stage.nodeId === "licenses",
  )!;
  assert.equal(
    licenses.records[0].unavailableDocuments[0].reason,
    receipt.evidenceGap,
  );
  const cited = records[0].analysis.research.licenses.citations[0];
  const alternate = { url: source.url, markdown: "A different search excerpt." };
  const otherSearch: UsageReservation = {
    ...usage[0],
    id: "another-search",
    result: { binding: "firecrawl", pages: [alternate], creditsUsed: 2 },
  };
  usage.push(otherSearch);
  cited.quote = alternate.markdown;
  assert.equal(verify().passed, false, "another receipt for the URL cannot supply the quote");
  assert.equal(verify().quotesVerified, 1);
  coverage.sourceRequestId = otherSearch.id;
  assert.equal(verify().passed, false, "changing the search reference cannot change the original receipt");
  assert.equal(verify().quotesVerified, 1);
  coverage.sourceRequestId = usage[0].id;
  cited.quote = source.markdown;
  const originalSearch = usage[0].result;
  usage[0].result = {
    binding: "firecrawl", creditsUsed: 2,
    pages: [{ ...source, markdown: "x".repeat(1000) + cited.quote }],
  };
  assert.equal(verify().passed, false, "the excerpt ends before the quote");
  limits.maxDocumentChars = 2000;
  assert.equal(verify().passed, false, "raising the reported limit cannot extend the paid request");
  limits.maxDocumentChars = 1000;
  usage[0].result = originalSearch;
  receipt.status = "reserved";
  assert.equal(verify().passed, false);
  receipt.status = "settled";
  receipt.actualMicros = 1000;
  receipt.result = { creditsUsed: 1 };
  assert.equal(verify().passed, true);
  cited.quote = alternate.markdown;
  assert.equal(verify().passed, false, "reconciling the scrape does not change its source");
  coverage.sourceRequestId = otherSearch.id;
  assert.equal(verify().passed, false, "settlement keeps the original search reference");
  coverage.sourceRequestId = usage[0].id;
  usage.pop();
  // Reconciliation records billing only. It cannot supply missing evidence.
  cited.quote = "Absent from the original search.";
  receipt.result = { creditsUsed: 1, url: source.url, markdown: cited.quote };
  assert.equal(verify().passed, false);
  cited.quote = source.markdown;
  records[0].analysis.research.licenses.status = "known";
  assert.equal(verify().passed, false);
  records[0].analysis.research.licenses.status = "unknown";
  Object.assign(coverage, { statusCode: 502 });
  assert.equal(verify().passed, false);
});

test("Idaho Firecrawl limit blocks additional paid requests and never retries ambiguous failures", async () => {
  let calls = 0;
  const bounded = boundedIdahoFirecrawl(async () => {
    calls++;
    return Response.json({ success: true });
  });
  for (let i = 0; i < idahoMaximumFirecrawlRequests; i++)
    await bounded.firecrawlFetch("https://api.firecrawl.dev/v2/search", {
      method: "POST",
    });
  await assert.rejects(
    bounded.firecrawlFetch("https://api.firecrawl.dev/v2/scrape", {
      method: "POST",
    }),
    /ceiling/,
  );
  assert.equal(calls, idahoMaximumFirecrawlRequests);
  await bounded.firecrawlFetch(
    "https://api.firecrawl.dev/v2/team/credit-usage",
  );
  let attempts = 0;
  const failed = boundedIdahoFirecrawl(async () => {
    attempts++;
    throw new Error("Unknown provider outcome");
  });
  await assert.rejects(
    failed.firecrawlFetch("https://api.firecrawl.dev/v2/search", {
      method: "POST",
    }),
    /Unknown provider/,
  );
  assert.equal(attempts, 1);
});

test("Excel text parts preserve long and untrusted source text without oversized or clipped cells", () => {
  const text = "=DO_NOT_EXECUTE()\n" + "quoted Idaho text 🏔️\n".repeat(4000);
  const parts = workbookTextParts(text);
  assert.equal(parts.join(""), text);
  assert.ok(
    parts.every((part) => part.length <= 1200 && part.split("\n").length <= 17),
  );
  assert.deepEqual(workbookTextParts(undefined), [""]);
});

test("a failed-review trial still produces Excel output and a clearly ineligible cost projection", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "idaho-failed-review-"));
  try {
    const { run } = await workflowFixture();
    run.mode = "trial";
    run.status = "completed";
    run.inputCount = 5;
    run.spentMicros = 100_000;
    run.reservedMicros = 0;
    run.nodeIds = ["rewrite"];
    run.graph = {
      nodes: [
        {
          id: "rewrite",
          kind: "agent",
          label: "Rewrite",
          enabled: true,
          configuration: {},
          models: {},
          position: { x: 0, y: 0 },
        },
      ],
      edges: [],
    };
    run.nodeStates = {
      rewrite: {
        status: "completed",
        processed: 5,
        total: 5,
        failedRecords: 2,
      },
    };
    const projection = informationalIdahoProjection(run)!;
    assert.equal(projection.approvalEligible, false);
    assert.equal(projection.failedRecords, 2);
    assert.equal(projection.expectedMicros, 2_000_000);
    const successful = structuredClone(run);
    successful.nodeStates.rewrite.failedRecords = 0;
    const successfulProjection = informationalIdahoProjection(successful)!;
    assert.equal(successfulProjection.failedRecords, 0);
    assert.match(successfulProjection.basis, /completed trial/);
    assert.doesNotMatch(successfulProjection.basis, /resolve failed records/);
    assert.equal(
      informationalIdahoProjection({ ...run, status: "running" }),
      null,
    );
    assert.equal(
      informationalIdahoProjection({ ...run, reservedMicros: 1 }),
      null,
    );
    const call: UsageReservation = {
      id: "request",
      runId: run.id,
      nodeId: "rewrite",
      fingerprint: "test",
      status: "settled",
      actualMicros: 100_000,
      maximumMicros: 200_000,
      description: "Fixture model",
      createdAt: "now",
    };
    const costs = {
      ...idahoCosts([run], [call]),
      simulated: true,
      codex: new ManualCodexUsage(resolveManualConfig({}), "offline").report(),
      historicalCodex: null,
      totalCodexEstimatedMicros: 0,
      combinedSettledAndEstimatedMicros: 100_000,
      estimate: null,
      informationalProjection: projection,
      bulkApproved: false,
      note: "Offline regression fixture",
    };
    const rows = Array.from({ length: 5 }, (_, index) => ({
      id: String(index),
      name: `Fixture ${index}`,
      source: "fixture",
      jurisdiction: "Idaho, USA",
      status: "unknown",
      originalText: "=Untrusted source text",
      rewrittenText: index < 3 ? "Reviewed draft" : undefined,
      errors: index < 3 ? [] : ["Rewrite needs clarification"],
      analysis: {
        ...Object.fromEntries(
          allAnalysisNames.map((name) => [
            name,
            { status: "unknown", findings: {}, evidence: [] },
          ]),
        ),
        rewriteValidation: {
          allChecksPassed: index < 3,
          feedback: "Fixture review",
          checks: [
            "dutyPreservation",
            "legalRequirements",
            "inclusiveLanguage",
            "readability",
            "factualAccuracy",
          ].map((name) => ({ name, passed: index < 3 })),
        },
      },
    }));
    const incomplete = structuredClone(rows[0]);
    incomplete.analysis.rewriteValidation.checks.pop();
    assert.equal(idahoQuality([incomplete]).acceptedRewrites, 0);
    const filename = await writeIdahoWorkbook(root, rows, costs);
    const book = new ExcelJS.Workbook();
    await book.xlsx.readFile(filename);
    assert.equal(book.getWorksheet("merged (master + legal)")!.rowCount, 7);
    assert.equal(
      book.getWorksheet("merged (master + legal)")!.getRow(2).cellCount,
      76,
    );
    assert.equal(
      book.getWorksheet("Documents")!.getCell("C2").type,
      ExcelJS.ValueType.String,
      "Never turn source text into a formula",
    );
    const master = book.getWorksheet("merged (master + legal)")!;
    const preference = (master.getRow(2).values as unknown[]).indexOf("isDegreeDesirable");
    assert.ok(preference > 0);
    master.spliceColumns(preference, 1);
    const legacyWorkbook = Buffer.from(await book.xlsx.writeBuffer());
    await book.xlsx.readFile(path.join(root, "idaho-trial-diagnostics.xlsx"));
    assert.equal(book.getWorksheet("Overview")!.getCell("B12").value, 2);
    assert.match(
      String(book.getWorksheet("Overview")!.getCell("B19").value),
      /not an eligible bulk quote/,
    );
    const quality = JSON.parse(
      await readFile(path.join(root, "quality-review.json"), "utf8"),
    );
    assert.equal(quality.acceptedRewrites, 3);
    assert.equal(quality.needsReview, 2);
    assert.equal(quality.analyzed, 5);
    const legacyRows = structuredClone(rows);
    for (const row of legacyRows) Reflect.deleteProperty(row.analysis, "desirable");
    assert.equal(idahoQuality(legacyRows).analyzed, 0, "Current runs require Q2a");
    await writeIdahoWorkbook(root, legacyRows, costs, legacyWorkbook);
    const oldQuality = JSON.parse(
      await readFile(path.join(root, "quality-review.json"), "utf8"),
    );
    assert.equal(oldQuality.analyzed, 5, "All seven legacy tasks are present");
    const regenerated = await writeIdahoWorkbook(root, legacyRows, costs);
    const regeneratedBook = new ExcelJS.Workbook();
    await regeneratedBook.xlsx.readFile(regenerated);
    const header = regeneratedBook
      .getWorksheet("merged (master + legal)")!
      .getRow(2);
    assert.equal(header.cellCount, 76);
    assert.ok(Object.values(header.values).includes("isDegreeDesirable"));
    const readQuality = async () =>
      JSON.parse(
        await readFile(path.join(root, "quality-review.json"), "utf8"),
      );
    assert.equal(
      (await readQuality()).analyzed,
      5,
      "Reformatting cannot add an analysis task",
    );
    const skipped = legacyRows.map((row) => ({
      ...row,
      degreeAnalysis: { degreeRequirementStatus: { isDegreeDesirable: null } },
    }));
    await writeIdahoWorkbook(root, skipped, costs);
    assert.equal(
      (await readQuality()).analyzed,
      0,
      "Skipped Q2a on current records stays incomplete",
    );
    await assert.rejects(
      writeIdahoWorkbook(root, skipped, costs, legacyWorkbook),
      /Only an original pre-Q2a workbook/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Idaho output acceptance rejects changed source fields, wrong jurisdiction and missing analysis", () => {
  const { rows } = idahoSelection(fixture().csv);
  const adapted = rows.slice(0, 5).map((row, index) => ({
    id: `asset:${index + 1}`,
    source: "asset",
    name: row["Class Title"],
    text: idahoText(row),
    metadata: row,
    jurisdiction: "Idaho, USA",
  }));
  const results = adapted.map((row) => ({
    ...row,
    titleCode: row.metadata["Class Code"],
    originalText: row.text,
    rewrittenText: row.text,
    status: "unknown",
    errors: [],
    analysis: {
      ...Object.fromEntries(
        allAnalysisNames.map((name) => [
          name,
          { status: "unknown", findings: {}, evidence: [] },
        ]),
      ),
      compare: { status: "unknown", missingEvidence: ["No reference dataset"] },
      "compare-license": {
        status: "unknown",
        missingEvidence: ["No researched education evidence"],
      },
      rewriteValidation: {
        allChecksPassed: true,
        checks: [
          "dutyPreservation",
          "legalRequirements",
          "inclusiveLanguage",
          "readability",
          "factualAccuracy",
        ].map((name) => ({ name, passed: true })),
      },
    },
  }));
  const sampled = adapted.map((row) => row.id);
  verifyIdahoResults(rows, "asset", sampled, adapted, results);
  const incorrect = structuredClone(results);
  incorrect[0].jurisdiction = "New Jersey, USA";
  assert.throws(
    () => verifyIdahoResults(rows, "asset", sampled, adapted, incorrect),
    /wrong jurisdiction/,
  );
  const changed = structuredClone(adapted);
  changed[0].text = "Source was summarized";
  assert.throws(
    () => verifyIdahoResults(rows, "asset", sampled, changed, results),
    /changed an Idaho source/,
  );
  const missing = results.map((row) => ({
    ...row,
    analysis: { ...row.analysis } as Record<string, unknown>,
  }));
  delete missing[0].analysis.evidence;
  assert.throws(() =>
    verifyIdahoResults(rows, "asset", sampled, adapted, missing),
  );
});

test("Idaho selection preserves the first 100 parsed rows, exact fields, multiline quotes and identifiers", () => {
  const { rows, csv } = fixture();
  const selected = idahoSelection(csv);
  assert.equal(selected.records, 101);
  assert.deepEqual(selected.rows, rows.slice(0, 100));
  assert.deepEqual(parse(selected.csv, { columns: true }), rows.slice(0, 100));
  assert.equal(selected.rows[0]["Class Code"], "0001");
  assert.throws(
    () => idahoSelection(csv.replace("Class Title", "Wrong title")),
    /Unexpected Idaho/,
  );
  assert.throws(() => idahoSelection("Class Code\n1\n"), /at least 100/);
});

test("Idaho import keeps a byte-identical local original and refuses to overwrite a different original", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "idaho-import-test-"));
  try {
    const source = path.join(root, "source.csv"),
      target = path.join(root, "local");
    const { csv } = fixture();
    await writeFile(source, csv);
    const imported = await prepareIdahoData(source, target);
    assert.equal(imported.sourceSha256, sha256(csv));
    assert.equal(await readFile(imported.source, "utf8"), csv);
    assert.equal(
      parse(await readFile(imported.fixture), { columns: true }).length,
      100,
    );
    await prepareIdahoData(source, target);
    await writeFile(source, csv.replace("Idaho job 1", "Different job"));
    await assert.rejects(prepareIdahoData(source, target), /differs/);
    assert.equal(await readFile(imported.source, "utf8"), csv);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Idaho browser acceptance requires upload-first and never accepts bulk approval", () => {
  const actions: BrowserObservation[] = [
    ["POST", "assets"],
    ["POST", "account/api-key"],
    ["POST", "chat"],
    ["GET", "runs/trial/results"],
    ["GET", "assets/download"],
    ["POST", "runs"],
  ].map(([method, route], order) => ({
    method,
    route: `/api/live-workflows/groups/1/${route}`,
    status: 200,
    order,
  }));
  verifyIdahoActions(actions, ["download"]);
  assert.throws(
    () =>
      verifyIdahoActions(
        [actions[1], actions[0], ...actions.slice(2)],
        ["download"],
      ),
    /first browser mutation/,
  );
  assert.throws(
    () =>
      verifyIdahoActions(
        [
          ...actions,
          {
            method: "POST",
            route: "/api/live-workflows/groups/1/runs/bulk/start",
            status: 200,
            order: 7,
          },
        ],
        ["download"],
      ),
    /Never approve/,
  );
  assert.throws(
    () =>
      verifyIdahoActions(
        actions.filter((action) => !action.route.endsWith("/download")),
        ["download"],
      ),
    /Download every output/,
  );
});

test("Idaho costs reconcile zero-cost stages, settled and unresolved calls, and analysis subtasks without double billing", () => {
  const run = {
    id: "trial",
    mode: "trial",
    nodeIds: ["normalize", "analyze"],
    graph: {
      nodes: ["normalize", "analyze"].map((id) => ({
        id,
        label: id,
        kind: "agent" as const,
        enabled: true,
        configuration: {},
        position: { x: 0, y: 0 },
        models: { default: "luna" },
        reasoningEffort: "max" as const,
      })),
      edges: [],
    },
  } satisfies Pick<YpWorkflowRun, "id" | "mode" | "nodeIds" | "graph">;
  const call = {
    id: stableRequestId("trial:analyze:record:degrees"),
    runId: "trial",
    nodeId: "analyze",
    status: "settled",
    actualMicros: 1234,
    maximumMicros: 5000,
    result: { tokensIn: 100, tokensOut: 200, content: "Private model content" },
    fingerprint: "hash",
    description: "Model luna",
    createdAt: "now",
  } satisfies UsageReservation;
  const unknown = {
    ...call,
    id: "unresolved",
    status: "unknown" as const,
    actualMicros: undefined,
    result: undefined,
  };
  const costs = idahoCosts([run], [call, unknown], ["record"]);
  assert.equal(costs.agents[0].settledMicros, 0);
  assert.equal(costs.agents[1].settledMicros, 1234);
  assert.equal(costs.totals.settledMicros, 1234);
  assert.equal(costs.totals.reservedMicros, 5000);
  assert.equal(
    costs.analysisTasks.find((task) => task.task === "degrees")!.settledMicros,
    1234,
  );
  assert.equal(costs.unmatchedAnalysisRequests, 1);
  assert.ok(!JSON.stringify(costs).includes("Private model content"));
  assert.throws(() => idahoCosts([run], [call, call]), /Duplicate ledger/);
  const web: UsageReservation = {
    ...call,
    id: "web",
    description: "firecrawl:search",
    maximumMicros: 11880,
    actualMicros: 1980,
    result: { creditsUsed: 2 },
    creditUsage: {
      provider: "firecrawl",
      bindingId: "firecrawl",
      operation: "search",
      maximumCredits: 12,
      actualCredits: 2,
      creditMicros: 990,
    },
  };
  const mixed = idahoCosts(
    [run],
    [
      call,
      web,
      {
        ...web,
        id: "uncertain-web",
        status: "unknown",
        actualMicros: undefined,
        result: undefined,
        creditUsage: { ...web.creditUsage!, actualCredits: undefined },
      },
    ],
  );
  assert.equal(mixed.totals.modelMicros, 1234);
  assert.equal(mixed.totals.firecrawlMicros, 1980);
  assert.equal(
    mixed.totals.settledMicros,
    3214,
    "Firecrawl is included exactly once",
  );
  assert.equal(mixed.totals.firecrawlCredits, 2);
  assert.equal(mixed.totals.firecrawlReservedCredits, 12);
  assert.equal(mixed.totals.reservedMicros, 11880);
  assert.equal(
    mixed.totals.tokensOut,
    200,
    "Credits must not be counted as model tokens",
  );
});
