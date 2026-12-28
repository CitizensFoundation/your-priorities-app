import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { UsageReservation } from "../../budget.js";
import { requireObservedDocument } from "../../firecrawl.js";
import { stableRequestId } from "../../runner/socketClient.js";
import { fingerprint } from "../../schemas.js";
import type { ManualHarness } from "./harness.js";

export const idahoResearchNodes = ["licenses", "education"];
export const idahoResearchLimits = {
  queriesPerRound: 2,
  maxPages: 3,
  maxSources: 4,
  maxFollowupRounds: 1,
  maxDocuments: 3,
  maxDocumentPages: 10,
  maxDocumentChars: 60000,
};
export const idahoMaximumFirecrawlRequests = 80;
export const idahoMaximumCreditsPerRequest = 12;

/** Independent receipt totals for comparing test reports with the browser Usage view. */
export function summarizeIdahoFirecrawl(usage: UsageReservation[]) {
  const entries = usage.filter((entry) => entry.creditUsage);
  const totals = (items: UsageReservation[]) => ({
    searches: items.filter((entry) => entry.creditUsage!.operation === "search")
      .length,
    scrapes: items.filter((entry) => entry.creditUsage!.operation === "scrape")
      .length,
    credits: items.reduce(
      (sum, entry) =>
        sum +
        (entry.status === "settled"
          ? (entry.creditUsage!.actualCredits ?? 0)
          : 0),
      0,
    ),
    reservedCredits: items.reduce(
      (sum, entry) =>
        sum +
        (entry.status !== "settled" ? entry.creditUsage!.maximumCredits : 0),
      0,
    ),
    unknownRequests: items.filter(
      (entry) =>
        entry.status === "unknown" ||
        (entry.status === "settled" &&
          entry.creditUsage!.actualCredits === undefined),
    ).length,
    costMicros: items.reduce(
      (sum, entry) =>
        sum + (entry.status === "settled" ? (entry.actualMicros ?? 0) : 0),
      0,
    ),
  });
  const keys = [
    ...new Set(
      entries.map((entry) =>
        JSON.stringify([
          entry.runId,
          entry.nodeId,
          entry.creditUsage!.bindingId,
        ]),
      ),
    ),
  ];
  return {
    ...totals(entries),
    rows: keys.map((key) => {
      const [runId, nodeId, bindingId] = JSON.parse(key) as string[];
      return {
        runId,
        nodeId,
        bindingId,
        ...totals(
          entries.filter(
            (entry) =>
              entry.runId === runId &&
              entry.nodeId === nodeId &&
              entry.creditUsage!.bindingId === bindingId,
          ),
        ),
      };
    }),
  };
}

/** A second bound in addition to the production ledger. No retry or provider fallback. */
export function boundedIdahoFirecrawl(request: typeof fetch = fetch) {
  let paidRequests = 0;
  const firecrawlFetch: typeof fetch = async (url, init) => {
    const address = String(url);
    assert.ok(
      [
        "https://api.firecrawl.dev/v2/search",
        "https://api.firecrawl.dev/v2/scrape",
        "https://api.firecrawl.dev/v2/team/credit-usage",
      ].includes(address),
      "Unexpected Firecrawl endpoint",
    );
    if (address.endsWith("/credit-usage")) {
      assert.equal(init?.method ?? "GET", "GET");
    } else {
      assert.equal(init?.method, "POST");
      assert.ok(
        paidRequests < idahoMaximumFirecrawlRequests,
        "Idaho research reached its paid-request ceiling; do not retry automatically",
      );
      paidRequests++;
    }
    return request(url, init);
  };
  return { firecrawlFetch, paidRequests: () => paidRequests };
}

function idahoFirecrawlBinding(
  creditMicros: number,
  maxCreditsPerRequest = idahoMaximumCreditsPerRequest,
): YpWorkflowConnector {
  return {
    id: "firecrawl",
    kind: "firecrawl",
    label: "Idaho web research",
    resourceId: "web",
    writeEnabled: false,
    settings: { creditMicros, maxCreditsPerRequest },
  };
}

/** Fixture setup only: credentials go directly to the service, never through Playwright. */
export async function prepareIdahoResearch(
  harness: ManualHarness,
  apiKey: string,
) {
  const binding = idahoFirecrawlBinding(1000);
  await harness.connectors.bind(1, 10, binding, { apiKey });
  const before = await harness.connectors.creditUsage(1, binding.id);
  assert.ok(
    before.planCredits > 0,
    "A known Firecrawl plan allowance is required",
  );
  assert.ok(
    before.remainingCredits >=
      idahoMaximumFirecrawlRequests * idahoMaximumCreditsPerRequest,
    "Insufficient Firecrawl credits for the bounded research pilot",
  );
  // Allocation of the user's $99 plan; included in processing, not an additional invoice.
  binding.settings.creditMicros = Math.ceil(99_000_000 / before.planCredits);
  await harness.connectors.bind(1, 10, binding, { apiKey });
  const { workspace } = await harness.request<YpWorkflowSnapshot>("");
  for (const node of workspace.graph.nodes)
    if (idahoResearchNodes.includes(node.id)) {
      Object.assign(node.configuration, idahoResearchLimits);
      node.recordBudgetMicros = 500_000;
    }
  await harness.request("/graph", "PUT", {
    graph: workspace.graph,
    revision: workspace.revision,
  });
  return { before, creditMicros: binding.settings.creditMicros };
}

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const array = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

export function supplementalDocumentReason(coverage: Record<string, unknown>) {
  const reason = coverage.recoveryReason ?? coverage.evidenceGap;
  // Frozen agents need the timeout signal even for a reviewed HTTP 500.
  return reason === "supplemental_document_timeout" && coverage.statusCode === 500
    ? "supplemental_document_http_500"
    : reason;
}

function searchExcerpt(prior: UsageReservation, url: unknown, maxChars: number) {
  const result = object(prior.result);
  if (
    prior.creditUsage?.operation !== "search" ||
    prior.evidenceGap ||
    result.evidenceGap
  )
    return;
  // The connector uses only the first exact URL match, bounded by the scrape limit.
  const page = array(result.pages).map(object).find((page) => page.url === url);
  if (typeof page?.markdown !== "string") return;
  const excerpt = page.markdown.slice(0, maxChars);
  return excerpt.trim() ? excerpt : undefined;
}

/** Rebuild the exact metered request. Result coverage alone cannot authorize a search or a larger excerpt. */
function matchesScrapeReceipt(
  entry: UsageReservation,
  prior: UsageReservation,
  url: unknown,
  maxPages: number,
  maxChars: number,
) {
  const credit = entry.creditUsage;
  if (credit?.operation !== "scrape" || credit.provider !== "firecrawl")
    return false;
  const bindingConfig = idahoFirecrawlBinding(credit.creditMicros, credit.maximumCredits);
  if (credit.bindingId !== bindingConfig.id) return false;
  return entry.fingerprint === fingerprint({
    id: entry.id,
    runId: entry.runId,
    recordId: entry.recordId,
    nodeId: entry.nodeId,
    binding: credit.bindingId,
    operation: "scrape",
    input: { url, sourceRequestId: prior.id, maxPages, maxChars },
    bindingConfig,
  });
}

/** Follow exact citations back to this record/stage's settled retrieval, not just another model response. */
export function verifyIdahoResearch(
  records: Record<string, unknown>[],
  usage: UsageReservation[],
  runId: string,
) {
  const findings: {
    recordId: string;
    name: string;
    nodeId: string;
    status: unknown;
    citations: number;
    sources: number;
    gaps: unknown[];
    review: unknown;
    limits: unknown;
  }[] = [];
  const issues: string[] = [];
  const reportedGaps = new Set<string>();
  let quotesVerified = 0;
  for (const job of records) {
    const analysis = object(job.analysis);
    for (const nodeId of idahoResearchNodes) {
      const stage = object(object(analysis.research)[nodeId]);
      if (!Object.keys(stage).length) {
        issues.push(`${job.id}: ${nodeId} has no completed research result`);
        continue;
      }
      const requests = usage.filter(
        (entry) =>
          entry.runId === runId &&
          entry.nodeId === nodeId &&
          entry.recordId === (job.parentId ?? job.id) &&
          entry.status === "settled" &&
          entry.creditUsage,
      );
      const sources = array(stage.sources).map(object);
      const limits = object(stage.limits);
      const maxChars = typeof limits.maxDocumentChars === "number"
        ? limits.maxDocumentChars : idahoResearchLimits.maxDocumentChars;
      const maxPages = typeof limits.maxDocumentPages === "number"
        ? limits.maxDocumentPages : idahoResearchLimits.maxDocumentPages;
      const recoveredExcerpts = new Map<unknown, string | undefined>();
      for (const [index, source] of sources.entries()) {
        const coverage = object(source.coverage);
        const reason = supplementalDocumentReason(coverage);
        if (
          reason !== "supplemental_document_timeout" &&
          reason !== "supplemental_document_http_500" &&
          reason !== "supplemental_document_bad_gateway"
        ) continue;
        // Fail closed even if the recovery receipt or its binding is invalid.
        recoveredExcerpts.set(source.url, undefined);
        // Research numbers every selected source, including those it doesn't
        // scrape. The ledger's recordId is the parent used for cost limits.
        const scrapeId = stableRequestId(`${runId}:${nodeId}:${job.id}:document:${index}`);
        const entry = usage.find((u) => u.id === scrapeId);
        const prior = requests.find((u) => u.id === coverage.sourceRequestId);
        const excerpt =
          prior && coverage.textSource !== "none"
            ? searchExcerpt(prior, source.url, maxChars)
            : undefined;
        // A settled target-site timeout may be reported by the result itself.
        // A reviewed Firecrawl 500 must be recorded on the receipt.
        const recordedReason =
          entry?.evidenceGap ??
          (entry?.status === "settled" &&
          reason !== "supplemental_document_http_500"
            ? object(entry.result).evidenceGap
            : undefined);
        if (
          coverage.requestId !== scrapeId ||
          !entry ||
          !prior ||
          recordedReason !== reason ||
          (entry.status !== "unknown" && entry.status !== "settled") ||
          (reason === "supplemental_document_http_500" &&
            (coverage.statusCode !== 500 ||
              coverage.textSource !== "earlier-search" ||
              stage.status !== "unknown" ||
              !excerpt)) ||
          entry.runId !== runId ||
          entry.nodeId !== nodeId ||
          entry.recordId !== (job.parentId ?? job.id) ||
          !entry.creditUsage ||
          prior.creditUsage?.bindingId !== entry.creditUsage.bindingId ||
          !source.truncated ||
          coverage.url !== source.url ||
          !matchesScrapeReceipt(entry, prior, source.url, maxPages, maxChars)
        )
          issues.push(
            `${job.id}: unavailable supplemental document lacks matching retrieval provenance`,
          );
        else {
          try {
            requireObservedDocument(
              prior,
              runId,
              nodeId,
              entry.creditUsage.bindingId,
              String(source.url),
              entry.recordId,
            );
            recoveredExcerpts.set(source.url, excerpt);
            reportedGaps.add(entry.id);
          } catch {
            issues.push(
              `${job.id}: the cited URL was absent from the retrieval that authorized the supplemental document`,
            );
          }
        }
      }
      const unanswered = array(stage.unansweredFollowups).map(object);
      for (const search of unanswered) {
        const entry = usage.find((u) => u.id === search.requestId);
        if (
          !entry ||
          entry.runId !== runId ||
          entry.nodeId !== nodeId ||
          entry.recordId !== (job.parentId ?? job.id) ||
          entry.evidenceGap !== "followup_search_timeout" ||
          entry.creditUsage?.operation !== "search" ||
          typeof search.query !== "string" ||
          stage.status !== "unknown" ||
          !array(stage.gaps).some(
            (gap) =>
              typeof gap === "string" && gap.includes(String(search.query)),
          )
        )
          issues.push(
            `${job.id}: unanswered follow-up is missing its receipt or evidence gap`,
          );
        else reportedGaps.add(entry.id);
      }
      const citations = array(stage.citations).map(object);
      const retrieved = requests.flatMap((entry) => {
        const result = object(entry.result);
        if (entry.evidenceGap || result.evidenceGap) return [];
        return entry.creditUsage!.operation === "search"
          ? array(result.pages).map(object)
          : [result];
      });
      for (const citation of citations) {
        const source = sources.find((source) => source.url === citation.url);
        const { quote, url } = citation;
        const exactQuote =
          typeof quote === "string" &&
          quote.length > 0 &&
          (recoveredExcerpts.has(url)
            ? recoveredExcerpts.get(url)?.includes(quote)
            : retrieved.some(
                (page) =>
                  page.url === url &&
                  typeof page.markdown === "string" &&
                  page.markdown.includes(quote),
              ));
        if (!source || !exactQuote)
          issues.push(
            `${job.id}: ${nodeId} citation is not an exact quote from its settled retrieval: ${citation.url}`,
          );
        else quotesVerified++;
        if (
          stage.status === "known" &&
          (source?.truncated ||
            source?.jurisdictionMatches !== true ||
            source?.authority === "secondary" ||
            object(source?.extraction).status !== "known" ||
            array(object(source?.extraction).gaps).length)
        )
          issues.push(
            `${job.id}: ${nodeId} claims certainty from incomplete/inapplicable evidence`,
          );
      }
      const review = object(stage.review);
      if (
        stage.status === "known" &&
        (!citations.length ||
          array(stage.gaps).length ||
          array(stage.conflicts).length ||
          review.supported !== true ||
          review.jurisdictionCorrect !== true ||
          review.conflictsResolved !== true ||
          array(review.issues).length)
      )
        issues.push(
          `${job.id}: ${nodeId} claims certainty despite unresolved review`,
        );
      findings.push({
        recordId: String(job.id),
        name: String(job.name),
        nodeId,
        status: stage.status,
        citations: citations.length,
        sources: sources.length,
        gaps: array(stage.gaps),
        review: stage.review,
        limits: stage.limits,
      });
    }
    for (const raw of array(object(job.degreeAnalysis).deepResearchResults)) {
      const row = object(raw);
      if (
        !idahoResearchNodes.some((nodeId) =>
          array(object(object(analysis.research)[nodeId]).citations).some(
            (c) =>
              object(c).url === row.sourceUrl &&
              object(c).quote === row.evidenceQuote,
          ),
        )
      )
        issues.push(
          `${job.id}: exported legal finding lacks a validated research citation`,
        );
    }
  }
  const parents = new Set(records.map((job) => job.parentId ?? job.id));
  for (const entry of usage)
    if (
      entry.runId === runId &&
      parents.has(entry.recordId) &&
      (entry.evidenceGap || object(entry.result).evidenceGap === "supplemental_document_timeout") &&
      !reportedGaps.has(entry.id)
    )
      issues.push(
        `${entry.recordId}: ${entry.nodeId} omitted an unavailable retrieval from its results`,
      );
  return {
    passed: !issues.length && findings.length > 0,
    quotesVerified,
    issues,
    known: findings.filter((row) => row.status === "known").length,
    unknown: findings.filter((row) => row.status === "unknown").length,
    findings,
  };
}

export async function saveIdahoResearch(
  harness: ManualHarness,
  output: string,
  prepared: Awaited<ReturnType<typeof prepareIdahoResearch>>,
  records: Record<string, unknown>[],
  paidRequests: number,
  resultRunId?: string,
) {
  const usage = await harness.request<UsageReservation[]>("/usage");
  const entries = usage.filter((entry) => entry.creditUsage);
  const summary = summarizeIdahoFirecrawl(entries);
  const after = await harness.connectors
    .creditUsage(1, "firecrawl")
    .catch(() => null);
  const snapshot = await harness.request<YpWorkflowSnapshot>("");
  const trial = snapshot.runs.find((run) => run.mode === "trial");
  const verification = verifyIdahoResearch(
    records,
    entries,
    resultRunId ?? trial?.id ?? "",
  );
  const report = {
    ...summary,
    verification,
    paidRequests,
    ...prepared,
    after,
    accountCreditDelta: after
      ? prepared.before.remainingCredits - after.remainingCredits
      : null,
    note: "Per-run credits come from settled provider receipts. The shared account delta may include other activity or delayed balance updates. Dollars allocate the $99 plan cost and are already included in processing totals.",
  };
  await writeFile(
    path.join(output, "research-report.json"),
    JSON.stringify(report, null, 2),
    { mode: 0o600 },
  );
  await writeFile(
    path.join(output, "research-sources.json"),
    JSON.stringify(
      entries.map((entry) => ({
        id: entry.id,
        runId: entry.runId,
        nodeId: entry.nodeId,
        recordId: entry.recordId,
        status: entry.status,
        evidenceGap: entry.evidenceGap,
        creditUsage: entry.creditUsage,
        result: entry.result,
      })),
      null,
      2,
    ),
    { mode: 0o600 },
  );
  return report;
}
