import assert from "node:assert/strict";
import { researchResponse } from "../researchFixture.js";
import { offlineProcessing } from "../manual/offlineProviders.js";

export const researchUrl = "https://example.gov/licensing/records-officer";
export const researchQuote = "A license is required.";
export function connectorFixtures(
  simulateFollowupTimeout = false,
  simulateDocumentTimeout = false,
) {
  const calls: { operation: string; body: Record<string, unknown> }[] = [];
  const slowQuery = "Idaho occupation-specific education exception fixture";
  const documentQuery = "Idaho supplemental classification document fixture";
  const timeoutUrl = "https://example.gov/classification/optional.pdf";
  let documentJobId: string | undefined;
  let affectedJobId: string | undefined;
  let remainingCredits = 100000;
  let hold: (() => Promise<void>) | undefined;
  const firecrawlFetch: typeof fetch = async (url, init) => {
    assert.equal(
      new Headers(init?.headers).get("authorization"),
      "Bearer fixture-firecrawl-key",
    );
    const address = String(url);
    if (address === "https://api.firecrawl.dev/v2/team/credit-usage")
      return Response.json({
        success: true,
        data: {
          remainingCredits,
          planCredits: 100000,
          billingPeriodStart: "2026-10-01T00:00:00Z",
          billingPeriodEnd: "2026-11-01T00:00:00Z",
        },
      });
    assert.ok(
      address === "https://api.firecrawl.dev/v2/search" ||
        address === "https://api.firecrawl.dev/v2/scrape",
    );
    const operation = address.endsWith("/search") ? "search" : "scrape";
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push({ operation, body });
    if (
      simulateFollowupTimeout &&
      operation === "search" &&
      body.query === slowQuery
    ) {
      const signal = init?.signal;
      assert.ok(signal);
      signal.throwIfAborted();
      return new Promise<Response>((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        }),
      );
    }
    if (
      simulateDocumentTimeout &&
      operation === "scrape" &&
      body.url === timeoutUrl
    )
      return new Response("", { status: 408 });
    if (operation === "search" && hold) {
      const wait = hold;
      hold = undefined;
      await wait();
    }
    const creditsUsed = operation === "search" ? 2 : 1;
    remainingCredits -= creditsUsed;
    const sourceUrl =
      simulateDocumentTimeout && body.query === documentQuery
        ? timeoutUrl
        : researchUrl;
    const document = {
      url: sourceUrl,
      title: "Fixture licensing authority",
      markdown: researchQuote,
      metadata: {
        sourceURL: sourceUrl,
        statusCode: 200,
        contentType: "text/html",
      },
    };
    return Response.json({
      success: true,
      id: `fixture-${calls.length}`,
      creditsUsed,
      data: operation === "search" ? { web: [document] } : document,
    });
  };
  const processing: typeof offlineProcessing = async (...args) => {
    const system = args[1];
    if (
      simulateDocumentTimeout &&
      system.startsWith("Plan authoritative research")
    ) {
      const input = JSON.parse(args[2]);
      if (input.topic === "professional license and degree requirements") {
        documentJobId ??= input.job.id;
        if (input.job.id === documentJobId)
          return {
            content: JSON.stringify({ queries: [documentQuery] }),
            tokensIn: 100,
            tokensOut: 100,
          };
      }
    }
    if (
      simulateFollowupTimeout &&
      system.includes("Synthesize only the extracted evidence")
    ) {
      const input = JSON.parse(args[2]);
      if (
        input.topic === "statutory education requirements and barriers" &&
        input.followupRoundsRemaining > 0
      ) {
        affectedJobId ??= input.job.id;
        if (input.job.id === affectedJobId)
          return {
            content: JSON.stringify({
              ...(researchResponse(system, input) as Record<
                string,
                YpWorkflowJson
              >),
              status: "unknown",
              gaps: ["Occupation-specific exception needs a follow-up"],
              followUpQueries: [slowQuery],
            }),
            tokensIn: 100,
            tokensOut: 100,
          };
      }
    }
    if (system.startsWith("Compare INPUT.job")) {
      const input = JSON.parse(args[2]);
      const education = input.reference.education[0];
      return {
        content: JSON.stringify({
          status: "unknown",
          agreements: [],
          disagreements: [],
          missingEvidence: ["No WVU or manual reference was supplied"],
          metrics: {},
          licenseComparisons: input.reference.references.map(
            (_: unknown, referenceIndex: number) => ({
              referenceIndex,
              researchEducationRequirement: null,
              researchComparisonExplanation:
                "Fixture license evidence does not establish education requirements",
              researchMatchesWvu: null,
              researchMatchesManual: null,
              requiresManualReview: true,
              recommendedAction: "Review evidence",
              sourceUrl: education.sourceUrl,
              evidenceQuote: education.evidenceQuote,
            }),
          ),
        }),
        tokensIn: 100,
        tokensOut: 100,
      };
    }
    if (
      [
        "Plan authoritative",
        "Select the strongest",
        "Extract only requirements",
        "Independently verify the synthesized",
      ].some((prefix) => system.startsWith(prefix)) ||
      system.includes("Synthesize only the extracted evidence")
    )
      return {
        content: JSON.stringify(researchResponse(system, JSON.parse(args[2]))),
        tokensIn: 100,
        tokensOut: 100,
      };
    return offlineProcessing(...args);
  };
  return {
    calls,
    firecrawlFetch,
    processing,
    holdNextSearch() {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      hold = () => gate;
      return release;
    },
  };
}
