import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "csv-parse/sync";
import {
  idahoHeaders,
  idahoSource,
  idahoText,
  sha256,
  type IdahoRow,
} from "./idahoData.js";
import {
  idahoResearchExperiment,
  idahoResearchStages,
} from "./interactiveBrowserIdaho.js";
import { offlineWorkflowCli } from "./headlessRehearsal.js";
import { analysisNames } from "./verification.js";
import type { ManualHarness } from "./harness.js";
import type { BrowserObservation } from "./interactiveBrowser.js";
import { profileIdahoInput } from "./idahoInputReport.js";
import { supplementalDocumentReason } from "./idahoResearch.js";

import { configureIdaho100Nodes, type IdahoModelProfile } from "./idaho100Models.js";

export const partnerRecords = 10;
export const partnerFirecrawlLimit = 160;
export const partnerExperiment = idahoResearchExperiment.replace(
  "Please process everything",
  "Please process all 10 uploaded records in one trial",
);
export const partnerInstructions = `<details><summary>First ten Idaho records — all agents</summary><p>Upload idaho-first-10.csv first, connect the imported test key, and send the request below. Both Firecrawl research agents run. Processing has a cumulative $5 cap; Codex is reported separately. No bulk run is requested. Missing source, reference or legal evidence stays explicit in the partner report.</p><pre>${partnerExperiment}</pre></details>`;

export async function preparePartnerData(
  directory: string,
  source = idahoSource,
  count: 10 | 50 | 100 = partnerRecords,
) {
  const original = await readFile(source);
  const parsed: IdahoRow[] = parse(original, {
    columns: true,
    bom: true,
    skip_empty_lines: true,
    max_record_size: 1_000_000,
  });
  assert.ok(
    parsed.length >= count,
    `Need at least ${count} Idaho source records`,
  );
  assert.deepEqual(Object.keys(parsed[0]), [...idahoHeaders]);
  const rows = parsed.slice(0, count);
  for (const row of rows) {
    assert.ok(row["Class Code"].trim() && row["Class Title"].trim());
    assert.ok(row.Summary.trim() || row.Qualifications.trim());
  }
  const csv =
    [idahoHeaders, ...rows.map((row) => idahoHeaders.map((key) => row[key]))]
      .map((row) =>
        row.map((value) => `"${value.replaceAll('"', '""')}"`).join(","),
      )
      .join("\r\n") + "\r\n";
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const fixture = path.join(directory, `idaho-first-${count}.csv`);
  await writeFile(fixture, csv, { mode: 0o600 });
  const selection = {
    originalRecords: parsed.length,
    sourceSha256: sha256(original),
    selectedRecords: count,
    fixtureSha256: sha256(csv),
    selection: `First ${count} parsed data records in original file order, preserving repeated codes`,
    rows: rows.map((row, index) => ({
      sourceRow: index + 1,
      classCode: row["Class Code"],
      name: row["Class Title"],
    })),
  };
  await writeFile(
    path.join(directory, "selection.json"),
    JSON.stringify(selection, null, 2),
  );
  const profile = profileIdahoInput(parsed);
  await writeFile(
    path.join(directory, "source-profile.json"),
    JSON.stringify(profile, null, 2),
  );
  return { fixture, rows, selection, profile };
}
export type PartnerData = Awaited<ReturnType<typeof preparePartnerData>>;

/** Fixture settings only. The live assistant still writes its own adapter and starts the trial. */
export async function configurePartnerGraph(
  harness: ManualHarness,
  profile?: IdahoModelProfile,
  idaho50 = false,
) {
  const { workspace } = await harness.request<YpWorkflowSnapshot>("");
  for (const node of workspace.graph.nodes) {
    if (node.id === "normalize")
      node.configuration.fields = { classCode: "Class Code" };
    if (node.id === "export") node.configuration.agentId = "skills-first";
    if (node.id === "rewrite" && idaho50)
      node.configuration.onRejectedRewrite = "keep_original_for_review";
    if (idaho50 && ["education", "licenses"].includes(node.id)) {
      node.configuration.onFollowupSearchTimeout = "record_gap";
      node.configuration.onSupplementalDocumentTimeout = "record_gap";
    }
  }
  if (profile) configureIdaho100Nodes(workspace.graph.nodes, profile);
  await harness.request("/graph", "PUT", {
    graph: workspace.graph,
    revision: workspace.revision,
  });
}

/** Separate ten-record rehearsal; the existing five-record operator stays unchanged. */
export async function offlinePartnerOperator(workspace: string) {
  const cli = <T>(...args: string[]) =>
    offlineWorkflowCli<T>(workspace, ...args);
  const snapshot = await cli<YpWorkflowSnapshot>("status");
  const asset = snapshot.assets.find((item) => item.source === "upload")!;
  await cli("data", asset.id);
  const root = path.join(workspace, "package");
  await writeFile(
    path.join(root, "source/adaptIdaho.ts"),
    `import { asJson, object, type Agent } from "./sdk.js";
export const run: Agent = async (context, input) => {
  if (!Array.isArray(input)) throw new Error("Expected CSV rows");
  const keys = ${JSON.stringify(idahoHeaders)};
  const rows = input.map(value => { const row = object(value); return {
    ...row, name: row["Class Title"], jurisdiction: "Idaho, USA",
    metadata: Object.fromEntries(keys.map(key => [key, row[key] ?? ""])),
    text: keys.map(key => key + ": " + String(row[key] ?? "")).join("\\n\\n")
  }; });
  await context.artifact("adapted-jobs.json", JSON.stringify(rows), "application/json");
  await context.progress(rows.length, rows.length);
  return asJson(rows);
};\n`,
  );
  const graph = snapshot.workspace.graph;
  for (const node of graph.nodes) {
    if (node.kind === "agent")
      node.enabled = idahoResearchStages.includes(node.id);
    if (node.id === "normalize") node.configuration.jurisdiction = "Idaho, USA";
    if (node.id === "analyze") delete node.configuration.tasks;
  }
  graph.nodes.push({
    id: "adapt-import",
    kind: "agent",
    label: "Adapt Idaho CSV",
    description:
      "Preserve all eight source fields, duplicate class codes and row identities.",
    entrypoint: "source/adaptIdaho.ts",
    enabled: true,
    models: {},
    configuration: {},
    position: { x: 40, y: 90 },
  });
  for (const edge of graph.edges)
    if (edge.target === "normalize") edge.target = "adapt-import";
  graph.edges.push({
    id: "idaho-normalize",
    source: "adapt-import",
    target: "normalize",
  });
  await writeFile(
    path.join(root, "graph.json"),
    JSON.stringify(graph, null, 2),
  );
  await cli("validate");
  const run = await cli<YpWorkflowRun>(
    "trial",
    "--sample",
    String(partnerRecords),
    asset.id,
  );
  return `Offline rehearsal: started all agents on a ten-record sample in trial ${run.id}. Missing reference data remains unknown.`;
}

function partnerStages(run: YpWorkflowRun) {
  return run.graph.nodes.some((node) => node.id === "desirable")
    ? idahoResearchStages
    : idahoResearchStages.filter((id) => id !== "desirable");
}

export function verifyPartnerSelection(
  data: PartnerData,
  uploadId: string,
  run: YpWorkflowRun,
  adapted: unknown,
  rows: Record<string, unknown>[],
) {
  const expected = new Map(
    data.rows.map((row, index) => [`${uploadId}:${index + 1}`, row]),
  );
  assert.equal(run.inputCount, expected.size);
  if (run.mode === "trial") {
    assert.equal(run.sample?.populationCount, expected.size);
    assert.deepEqual(new Set(run.sample.recordIds), new Set(expected.keys()));
  }
  assert.deepEqual(run.nodeIds, partnerStages(run));
  for (const id of partnerStages(run))
    assert.equal(run.nodeStates[id]?.status, "completed");
  assert.ok(Array.isArray(adapted));
  assert.equal(adapted.length, expected.size);
  assert.deepEqual(
    new Set(adapted.map((row) => row.id)),
    new Set(expected.keys()),
  );
  for (const row of adapted) {
    const original = expected.get(row.id)!;
    assert.equal(row.name, original["Class Title"]);
    assert.equal(row.text, idahoText(original));
    assert.deepEqual(row.metadata, original);
    assert.equal(row.source, uploadId);
  }
  assert.deepEqual(
    new Set(rows.map((row) => row.parentId ?? row.id)),
    new Set(expected.keys()),
  );
  for (const row of rows) {
    const original = expected.get(String(row.parentId ?? row.id))!;
    assert.equal(row.source, uploadId);
    assert.equal(row.originalText, idahoText(original));
    assert.equal(row.titleCode, original["Class Code"]);
    assert.equal(row.classCode, original["Class Code"]);
    assert.deepEqual(row.metadata, original);
    assert.equal(row.jurisdiction, "Idaho, USA");
  }
}

export function partnerStageCoverage(
  run: YpWorkflowRun,
  rows: Record<string, unknown>[],
) {
  const object = (value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  return partnerStages(run).map((nodeId) => ({
    nodeId,
    status: run.nodeStates[nodeId]?.status ?? "not_run",
    failedRecords: run.nodeStates[nodeId]?.failedRecords ?? 0,
    records: rows.map((row) => {
      const analysis = object(row.analysis);
      const result = object(
        ["licenses", "education"].includes(nodeId)
          ? object(analysis.research)[nodeId]
          : analysis[nodeId],
      );
      return {
        id: row.id,
        name: row.name,
        ...(nodeId === "analyze"
          ? { missingTasks: analysisNames.filter((task) => !analysis[task]) }
          : {}),
        unavailableDocuments: Array.isArray(result.sources)
          ? result.sources
              .map(object)
              .filter(
                (s) =>
                  object(s.coverage).evidenceGap ===
                  "supplemental_document_timeout" ||
                  object(s.coverage).evidenceGap === "supplemental_document_bad_gateway" ||
                  object(s.coverage).evidenceGap === "supplemental_document_http_500",
              )
              .map((s) => ({
                url: s.url,
                requestId: object(s.coverage).requestId,
                reason: supplementalDocumentReason(object(s.coverage)),
              }))
          : [],
        status: result.status ?? null,
        missingEvidence: result.missingEvidence ?? result.gaps ?? [],
        ...(Array.isArray(result.unansweredFollowups)
          ? {
              unansweredFollowups: result.unansweredFollowups
                .map(object)
                .filter((search) => typeof search.query === "string"),
            }
          : {}),
      };
    }),
  }));
}

export function verifyPartnerBrowserActions(
  requests: BrowserObservation[],
  downloads: string[],
  bulkId?: string,
) {
  const successful = requests.filter((item) => item.status === 200);
  const posts = successful.filter((item) => item.method === "POST");
  const uploads = posts.filter((item) => item.route.endsWith("/assets"));
  assert.equal(uploads.length, 1);
  assert.equal(posts[0], uploads[0], "Upload is the first browser mutation");
  assert.equal(posts.filter((item) => item.route.endsWith("/chat")).length, 1);
  assert.equal(
    posts.filter((item) => item.route.endsWith("/account/api-key")).length,
    1,
  );
  const mutations = posts.filter((item) =>
    /\/runs(?:$|\/[^/]+\/(start|resume)$)/.test(item.route),
  );
  assert.deepEqual(
    mutations.map((item) => item.route.slice(item.route.lastIndexOf("/runs"))),
    bulkId ? ["/runs", `/runs/${bulkId}/start`] : [],
    "Unexpected run approval or retry",
  );
  assert.ok(
    successful.some(
      (item) => item.method === "GET" && item.route.endsWith("/results"),
    ),
  );
  for (const id of downloads)
    assert.ok(
      successful.some(
        (item) => item.method === "GET" && item.route.endsWith(`/assets/${id}`),
      ),
    );
}

export function boundedPartnerFirecrawl(
  request: typeof fetch = fetch,
  limit = partnerFirecrawlLimit,
) {
  let paid = 0;
  const firecrawlFetch: typeof fetch = async (url, init) => {
    const address = String(url);
    assert.ok(
      ["search", "scrape", "team/credit-usage"].some(
        (endpoint) => address === `https://api.firecrawl.dev/v2/${endpoint}`,
      ),
    );
    if (!address.endsWith("/credit-usage")) {
      assert.equal(init?.method, "POST");
      assert.ok(
        paid < limit,
        "Partner test reached its Firecrawl request cap; no automatic retry",
      );
      paid++;
    }
    return request(url, init);
  };
  return { firecrawlFetch, paidRequests: () => paid };
}
