import test from "node:test";
import assert from "node:assert/strict";
import { researchResponse } from "./researchFixture.js";
import { analysisResponse } from "./analysisFixture.js";
import {
  legalClaimFields,
  reviewedFinding,
} from "../skillsFirstAnalyzer/provenance.js";
import type { Context } from "../runner/run.js";

type Agent = (
  context: Context,
  input: YpWorkflowJson,
) => Promise<YpWorkflowJson>;
const load = async (name: string) =>
  (
    (await import(
      new URL(
        `../../../workflow-packages/skills-first/source/${name}.ts`,
        import.meta.url,
      ).href
    )) as { run: Agent }
  ).run;
function context(overrides: Partial<Context> = {}): Context {
  const saved = new Map<string, YpWorkflowJson>();
  return {
    nodeId: "test",
    mode: "trial",
    configuration: { concurrency: 1 },
    model: async () => {
      throw new Error("Unexpected model call");
    },
    connector: async () => {
      throw new Error("Unexpected connector call");
    },
    progress: async () => {},
    checkpoint: async (key, value) => {
      saved.set(key, value);
    },
    restore: async (key) => saved.get(key),
    artifact: async () => {},
    cancelled: async () => false,
    ...overrides,
  };
}
const job = {
  id: "one",
  name: "Technician",
  text: "A license is required. Maintain equipment.",
  source: "fixture",
  jurisdiction: "New Jersey",
  status: "complete",
  analysis: {},
  citations: [],
  errors: [],
};
type PreferenceResult = YpSkillsFirstJobDescription & {
  analysis: Record<string, unknown>;
  status: string;
  errors: string[];
};

test("Q2a checks degree preferences independently for each verified level", async () => {
  const check = await load("desirable");
  const calls: string[] = [];
  const output = (await check(
    context({
      nodeId: "desirable",
      model: async (key, prompt, input) => {
        calls.push(key);
        assert.match(prompt, /advisable, advantageous, beneficial/);
        assert.match(prompt, /mandatory qualification alone/i);
        assert.match(prompt, /negated preference/);
        assert.deepEqual(Object.keys(input!).sort(), [
          "name",
          "sourcePassages",
          "text",
        ]);
        const preferred = key === "one:desirable";
        return {
          status: "known",
          findings: { isDegreeDesirable: preferred },
          evidenceIds: preferred ? ["p1", "p2"] : [],
        };
      },
    }),
    [
      {
        ...job,
        text: "A bachelor's is required.\nPreferred qualifications:\nA master's degree.",
        analysis: { mandatory: { findings: { isDegreeMandatory: true } } },
      },
      { ...job, id: "two", text: "A bachelor's degree is required." },
      { ...job, id: "three", status: "unknown", text: "Experience preferred." },
    ],
  )) as unknown as PreferenceResult[];
  assert.deepEqual(calls, [
    "one:desirable",
    "two:desirable",
    "three:desirable",
  ]);
  const [both, independent, missing] = output;
  assert.equal(
    both.degreeAnalysis.degreeRequirementStatus.isDegreeMandatory,
    true,
  );
  assert.equal(
    both.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable,
    true,
  );
  assert.equal(
    both.degreeAnalysis.degreePreferenceQuote,
    "Preferred qualifications:",
  );
  assert.deepEqual(both.analysis.desirable, {
    status: "known",
    findings: { isDegreeDesirable: true },
    evidence: ["Preferred qualifications:", "A master's degree."],
  });
  assert.equal(
    independent.degreeAnalysis.degreeRequirementStatus.isDegreeMandatory,
    null,
  );
  assert.equal(
    independent.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable,
    false,
  );
  assert.equal(
    missing.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable,
    false,
  );
  assert.equal(missing.status, "unknown");
});

test("Q2a isolates invalid responses and clears stale answers on retry", async () => {
  const check = await load("desirable");
  const answers = [
    { isDegreeDesirable: "true", evidenceIds: ["p0"] },
    { isDegreeDesirable: null, evidenceIds: [] },
    { isDegreeDesirable: true, evidenceIds: [] },
    { isDegreeDesirable: true, evidenceIds: ["p99"] },
    { isDegreeDesirable: false, evidenceIds: ["p0"] },
    { isDegreeDesirable: true, evidenceIds: ["p0"] },
  ];
  const rows = (await check(
    context({
      nodeId: "desirable",
      model: async (key) => {
        const { isDegreeDesirable, evidenceIds } =
          answers[Number(key.split(":")[0])];
        return {
          status: "known",
          findings: { isDegreeDesirable },
          evidenceIds,
        };
      },
    }),
    answers.map((_, i) => ({
      ...job,
      id: String(i),
      text: "A teaching certificate is beneficial.",
      analysis: {
        desirable: { findings: { isDegreeDesirable: true }, evidence: ["old"] },
      },
    })),
  )) as unknown as PreferenceResult[];
  for (const row of rows.slice(0, -1)) {
    assert.equal(row.status, "unknown");
    assert.equal(
      row.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable,
      null,
    );
    assert.equal(row.degreeAnalysis.degreePreferenceQuote, null);
    assert.equal(row.analysis.desirable, undefined);
    assert.ok(row.analysis.rejectedAnalysis);
    assert.match(row.errors[0], /^desirable:/);
  }
  assert.equal(
    rows.at(-1)!.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable,
    true,
  );
});

test("Q2a skips empty input, isolates invalid model JSON and propagates provider failures", async () => {
  const check = await load("desirable");
  let calls = 0;
  const rows = (await check(
    context({
      nodeId: "desirable",
      model: async () => {
        calls++;
        throw Object.assign(new Error("Invalid JSON"), {
          code: "record_invalid",
        });
      },
    }),
    [{ ...job, id: "empty", text: " " }, job],
  )) as unknown as PreferenceResult[];
  assert.equal(calls, 1);
  assert.match(rows[0].errors[0], /Missing job description/);
  assert.match(rows[1].errors[0], /Invalid JSON/);
  for (const row of rows)
    assert.equal(
      row.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable,
      null,
    );
  await assert.rejects(check(context(), [job]), /Unexpected model call/);
});

test("targeted evidence analysis runs degree extraction first; consistency includes its dependencies without reading-level spending", async () => {
  const analyze = await load("analysis");
  for (const [requested, expected] of [
    ["evidence", ["degrees", "evidence"]],
    [
      "consistency",
      [
        "degrees",
        "evidence",
        "mandatory",
        "licenses",
        "barriers",
        "consistency",
      ],
    ],
  ] as const) {
    const calls: string[] = [];
    const messages: string[] = [];
    const output = (await analyze(
      context({
        configuration: { tasks: [requested] },
        progress: async (_processed, _total, _child, _failed, message) => {
          if (message) messages.push(message);
        },
        model: async (key, _system, input) => {
          const name = key.split(":").at(-1)!;
          assert.equal(messages.at(-1), `Checking ${name} for ${job.name}`);
          const current = input as { analysis: Record<string, unknown> };
          if (name === "evidence") assert.ok(current.analysis.degrees);
          if (name === "consistency")
            for (const prerequisite of expected.slice(0, -1))
              assert.ok(current.analysis[prerequisite]);
          calls.push(name);
          return analysisResponse(name, job.text);
        },
      }),
      [job],
    )) as { analysis: Record<string, unknown> }[];
    assert.deepEqual(calls, expected);
    assert.ok(
      messages.includes(`Checked ${requested} for ${job.name} · known`),
    );
    assert.equal(output[0].analysis.readingLevel, undefined);
  }
  for (const tasks of [[], ["not-a-task"], "evidence", ["__proto__"]])
    await assert.rejects(
      analyze(context({ configuration: { tasks } }), [job]),
      /supported task names/,
    );
});

test("legacy analysis responses and unsupported quotes stay failed records rather than silently becoming findings", async () => {
  const analyze = await load("analysis");
  const rewrite = await load("rewrite");
  const responses: YpWorkflowJson[] = [
    {
      needsCollegeDegree: false,
      maximumDegreeRequirement: "Bachelor's degree",
      educationRequirements: [],
    },
    { status: "known", findings: {}, evidence: ["Invented requirement"] },
  ];
  for (const response of responses) {
    const analyzed = (await analyze(
      context({
        nodeId: "analyze",
        model: async () => response,
      }),
      [job],
    )) as Record<string, YpWorkflowJson>[];
    assert.equal(analyzed[0].status, "unknown");
    assert.equal((analyzed[0].errors as string[]).length, 1);
    const analysis = analyzed[0].analysis as Record<string, YpWorkflowJson>;
    assert.equal(
      analysis.degrees,
      undefined,
      "Rejected fields must not become accepted findings",
    );
    assert.deepEqual(
      (analysis.rejectedAnalysis as Record<string, YpWorkflowJson>).response,
      response,
    );
    assert.equal(typeof analysis.fleschKincaidGrade, "number");
    const rewritten = await rewrite(context(), analyzed);
    assert.deepEqual(
      rewritten,
      analyzed,
      "Failed records must not spend on a rewrite",
    );
  }
});

test("bounded document retrieval upgrades complete PDF evidence and preserves partial coverage as unknown", async () => {
  const stage = await load("research");
  for (const truncated of [false, true]) {
    const documents: Record<string, YpWorkflowJson>[] = [];
    const result = (await stage(
      context({
        nodeId: "licenses",
        configuration: {
          maxDocuments: 1,
          maxDocumentPages: 5,
          maxDocumentChars: 60000,
        },
        model: async (_key, system, input) => researchResponse(system, input),
        connector: async (
          _key,
          _binding,
          operation,
          input,
        ): Promise<YpWorkflowJson> => {
          if (operation === "search")
            return {
              requestId: "33333333-3333-4333-8333-333333333333",
              retrievedAt: "2026-10-01",
              pages: [
                {
                  url: "https://example.gov/statute.pdf",
                  markdown: "A license is required.",
                },
              ],
            };
          assert.equal(operation, "scrape");
          documents.push(input);
          return {
            markdown: "A license is required. Complete document evidence.",
            truncated,
            coverage: { parsedPages: 5, totalPages: truncated ? 10 : 5 },
            retrievedAt: "2026-10-02",
          };
        },
      }),
      [
        {
          ...job,
          analysis: {
            licenses: {
              status: "known",
              findings: { licenseType: "Original license finding" },
            },
          },
        },
      ],
    )) as any[];
    assert.equal(documents.length, 1);
    assert.equal(documents[0].maxPages, 5);
    assert.equal(
      result[0].analysis.research.licenses.status,
      truncated ? "unknown" : "known",
    );
    assert.equal(
      result[0].analysis.research.licenses.limits.fetchedDocuments,
      1,
    );
    assert.deepEqual(
      result[0].analysis.licenses,
      {
        status: "known",
        findings: { licenseType: "Original license finding" },
      },
      "Research must preserve the original license extraction",
    );
    assert.equal(result[0].citations[0].retrievedAt, "2026-10-02");
  }
});
test("education extraction fits the context bound after a citation-heavy license stage", async () => {
  const research = await load("research");
  const citations = Array.from({ length: 12 }, (_, index) => ({
    url: "https://example.gov/license",
    quote: `License provision ${index}. ` + "Exact source text. ".repeat(170),
    retrievedAt: "2026-10-01",
  }));
  const prior = {
    citations,
    gaps: ["The assignment is unspecified."],
    requirements: [{ statement: "Conditional license", citations }],
    educationRequirementResearchResults: citations.map(({ url, quote }) => ({
      sourceUrl: url, evidenceQuote: quote,
    })),
    sources: [{
      url: citations[0].url,
      extraction: { requirements: [{ quotes: citations.map(c => c.quote) }] },
    }],
  };
  const description = { ...job, citations: [...citations], analysis: { research: { licenses: prior } } };
  const url = "https://example.gov/classification";
  const markdown = "A license is required.\n" + "Retrieved document text. ".repeat(1200);
  let extractions = 0;
  const results = await research(context({
    nodeId: "education",
    configuration: { maxFollowupRounds: 0, maxDocuments: 1 },
    connector: async (_key, _binding, operation): Promise<YpWorkflowJson> =>
      operation === "scrape"
        ? { markdown, truncated: false, retrievedAt: "2026-10-02" }
        : {
            requestId: "33333333-3333-4333-8333-333333333333",
            retrievedAt: "2026-10-02", pages: [{ url, markdown }],
          },
    model: async (_key, system, input, role) => {
      if (role === "extract") {
        extractions++;
        const serialized = JSON.stringify(input);
        assert.ok(Buffer.byteLength(system + serialized) + 1024 + 65_536 <= 272_000);
        assert.equal(serialized.split(citations[0].quote).length - 1, 1);
        assert.ok(serialized.includes(prior.gaps[0]));
      }
      return researchResponse(system, input);
    },
  }), [description]) as typeof description[];
  assert.equal(extractions, 1);
  const saved = results[0].analysis.research.licenses;
  assert.deepEqual(saved.sources, prior.sources);
  assert.deepEqual(saved.requirements, prior.requirements);
  assert.deepEqual(saved.citations, prior.citations);
});

test("a supplemental timeout records the URL and preserves only evidence from the earlier search", async () => {
  const stage = await load("research");
  const address = "https://example.gov/supplement.html";
  const [result] = (await stage(
    context({
      nodeId: "education",
      configuration: { maxDocuments: 1, maxFollowupRounds: 0 },
      model: async (_key, system, input) => researchResponse(system, input),
      connector: async (_key, _binding, operation): Promise<YpWorkflowJson> =>
        operation === "search"
          ? {
              requestId: "search",
              retrievedAt: "2026-10-01",
              pages: [{ url: address, markdown: "A license is required." }],
            }
          : {
              evidenceGap: "supplemental_document_timeout",
              requestId: "doc",
              markdown: "A license is required.",
              truncated: true,
              retrievedAt: "2026-10-01",
              coverage: {
                url: address,
                requestId: "doc",
                sourceRequestId: "search",
                textSource: "earlier-search",
                evidenceGap: "supplemental_document_timeout",
              },
            },
    }),
    [job],
  )) as any[];
  const found = result.analysis.research.education;
  assert.deepEqual(result.errors, []);
  assert.equal(found.status, "unknown");
  assert.ok(found.gaps.some((gap: string) => gap.includes(address)));
  assert.equal(found.sources[0].coverage.sourceRequestId, "search");
  assert.equal(found.citations[0].quote, "A license is required.");
  assert.equal(result.citations[0].retrievedAt, "2026-10-01");
});

test("a reviewed HTTP 500 leaves a gap even if every citation comes from a healthy source", async () => {
  const stage = await load("research");
  const healthy = "https://example.gov/rule";
  const failed = "https://example.gov/supplement";
  const markdown = "A license is required.";
  const [result] = (await stage(
    context({
      nodeId: "education",
      configuration: {
        maxDocuments: 2,
        maxSources: 2,
        maxFollowupRounds: 0,
        queriesPerRound: 1,
      },
      model: async (_key, system, input) => researchResponse(system, input),
      connector: async (
        _key,
        _binding,
        operation,
        input,
      ): Promise<YpWorkflowJson> => {
        if (operation === "search")
          return {
            requestId: "search",
            pages: [
              { url: healthy, markdown },
              { url: failed, markdown },
            ],
          };
        if (input.url === healthy) return { markdown, truncated: false };
        assert.equal(input.url, failed);
        return {
          markdown,
          truncated: true,
          evidenceGap: "supplemental_document_timeout",
          coverage: {
            requestId: "doc2",
            sourceRequestId: "search",
            url: failed,
            statusCode: 500,
            textSource: "earlier-search",
            evidenceGap: "supplemental_document_timeout",
          },
        };
      },
    }),
    [job],
  )) as any[];
  assert.deepEqual(result.errors, []);
  const found = result.analysis.research.education;
  assert.ok(found.citations.length > 0);
  assert.ok(
    found.citations.every(
      (citation: { url: string }) => citation.url === healthy,
    ),
  );
  assert.equal(found.status, "unknown");
  assert.ok(
    found.gaps.some(
      (gap: string) => gap.includes(failed) && gap.includes("HTTP 500"),
    ),
  );
  assert.equal(found.sources[1].retrievalKey, `${job.id}:search:0:0`);
  assert.equal(found.sources[1].coverage.statusCode, 500);
});

for (const [reason, expectedMessage] of [
  ["supplemental_document_timeout", "timed out"],
  ["supplemental_document_bad_gateway", "HTTP 502"],
  ["supplemental_document_http_500", "HTTP 500"],
])
  test(`an unavailable linked document (${reason}) with no excerpt contributes no extraction or citation`, async () => {
    const stage = await load("research");
    const official = "https://example.gov/licensing";
    const linked = "https://example.gov/linked-rule";
    const extracted: string[] = [];
    const [row] = (await stage(
      context({
        nodeId: "education",
        configuration: {
          maxDocuments: 2,
          maxSources: 2,
          maxFollowupRounds: 1,
          queriesPerRound: 1,
        },
        connector: async (
          _key,
          _binding,
          operation,
          input,
        ): Promise<YpWorkflowJson> => {
          if (operation === "search")
            return {
              requestId: "search",
              pages: [{ url: official, markdown: "A license is required." }],
            };
          if (input.url === official)
            return {
              requestId: "doc1",
              markdown: "A license is required.",
              truncated: false,
              links: [{ url: linked, title: "Linked rule" }],
            };
          assert.equal(input.url, linked);
          assert.equal(input.sourceRequestId, "doc1");
          return {
            requestId: "doc2",
            ...(reason.endsWith("gateway") ? { evidenceGap: reason } : {}),
            markdown: "",
            truncated: true,
            coverage: {
              url: linked,
              sourceRequestId: "doc1",
              requestId: "doc2",
              textSource: "none",
              ...(!reason.endsWith("gateway") ? { evidenceGap: reason } : {}),
            },
          };
        },
        model: async (key, system, input) => {
          if (system.startsWith("Extract only requirements"))
            extracted.push(key);
          const response = researchResponse(system, input);
          if (key.endsWith(":synthesis:0"))
            return {
              ...(response as Record<string, YpWorkflowJson>),
              status: "unknown",
              gaps: ["Review the linked rule"],
              followUpQueries: ["linked rule"],
            };
          return response;
        },
      }),
      [job],
    )) as any[];
    assert.deepEqual(row.errors, []);
    const found = row.analysis.research.education;
    assert.equal(extracted.length, 1);
    assert.equal(found.status, "unknown");
    assert.ok(
      found.gaps.some(
        (gap: string) =>
          gap.includes(linked) && gap.includes(expectedMessage),
      ),
    );
    assert.ok(
      found.citations.length &&
        found.citations.every((c: { url: string }) => c.url === official),
    );
    assert.equal(
      found.sources.find((s: { url: string }) => s.url === linked).extraction
        .status,
      "unknown",
    );
  });

test("unsupported citations isolate the affected record and preserve original evidence", async () => {
  const stage = await load("research");
  const counts: number[] = [];
  const result = (await stage(
    context({
      nodeId: "licenses",
      connector: async () => ({
        retrievedAt: "2026-10-01T00:00:00.000Z",
        pages: [
          {
            url: "https://example.gov",
            markdown: "A license is required.",
          },
        ],
      }),
      model: async (_key, system, input) => {
        const response = researchResponse(system, input);
        if (
          system.startsWith("Extract only requirements") &&
          (input as { job: { id: string } }).job.id === "one"
        )
          return {
            status: "known",
            requirements: [
              {
                statement: "Missing",
                quotes: ["No license is required."],
              },
            ],
            gaps: [],
          };
        return response;
      },
      progress: async (_done, _total, _child, failed) => {
        if (failed !== undefined) counts.push(failed);
      },
    }),
    [job, { ...job, id: "two" }],
  )) as Record<string, YpWorkflowJson>[];
  assert.equal(result[0].status, "unknown");
  assert.equal(result[0].text, job.text);
  assert.deepEqual(result[0].citations, []);
  assert.match(String(result[0].errors), /not supported/);
  assert.equal(result[1].status, "complete");
  assert.equal(
    (result[1].citations as { retrievedAt: string }[])[0].retrievedAt,
    "2026-10-01T00:00:00.000Z",
  );
  assert.equal(counts.at(-1), 1);
});
test("paid provider failures pause execution while invalid records skip downstream spending", async () => {
  const stage = await load("research");
  const result = (await stage(context(), [
    { ...job, errors: ["analysis: invalid response"], status: "unknown" },
  ])) as Record<string, YpWorkflowJson>[];
  assert.equal(result[0].status, "unknown");
  await assert.rejects(
    stage(
      context({
        model: async (_key, system, input) => researchResponse(system, input),
        connector: async () => {
          throw new Error("Provider unavailable");
        },
      }),
      [job],
    ),
    /Provider unavailable/,
  );
});
test("research replay keeps paid model inputs identical for both new and legacy cached searches", async () => {
  const stage = await load("research");
  for (const retrievedAt of [undefined, "2026-10-01T00:00:00.000Z"]) {
    const prompts: YpWorkflowJson[] = [];
    const connector = async () => ({
      ...(retrievedAt ? { retrievedAt } : {}),
      pages: [
        { url: "https://example.gov", markdown: "A license is required." },
      ],
    });
    const model: Context["model"] = async (key, system, input) => {
      prompts.push({ key, system, input });
      return researchResponse(system, input);
    };
    await stage(context({ connector, model }), [job]);
    await stage(context({ connector, model }), [job]);
    assert.ok(prompts.length >= 10);
    assert.deepEqual(
      prompts.slice(0, prompts.length / 2),
      prompts.slice(prompts.length / 2),
    );
  }
});

test("rewrite repairs retain the previous proposal and every review so later corrections do not erase earlier ones", async () => {
  const rewrite = await load("rewrite");
  let attempt = 0;
  const proposals = [
    "Draft with two issues",
    "Draft with first issue fixed",
    job.text,
  ];
  const feedback = [
    "Restore the license requirement",
    "Restore the original duty wording",
  ];
  const result = (await rewrite(
    context({
      nodeId: "rewrite",
      model: async (_key, _system, input, role): Promise<YpWorkflowJson> => {
        if (role !== "review") {
          const revision = input as Record<string, YpWorkflowJson>;
          const history = revision.reviewHistory as { feedback: string }[];
          assert.deepEqual(
            history.map((review) => review.feedback),
            feedback.slice(0, attempt),
          );
          if (attempt)
            assert.equal(
              (revision.previousProposal as { text: string }).text,
              proposals[attempt - 1],
            );
          else assert.equal(revision.previousProposal, undefined);
          return { text: proposals[attempt++], changes: [] };
        }
        const passed = attempt === 3;
        return {
          allChecksPassed: passed,
          checks: [
            "dutyPreservation",
            "legalRequirements",
            "inclusiveLanguage",
            "readability",
            "factualAccuracy",
          ].map((name) => ({
            name,
            passed,
            reason: passed ? "Preserved" : "Restore source meaning",
          })),
          feedback: feedback[attempt - 1] ?? "",
        };
      },
    }),
    [job],
  )) as { rewrittenText: string; errors: string[] }[];
  assert.equal(attempt, 3);
  assert.equal(result[0].rewrittenText, job.text);
  assert.deepEqual(result[0].errors, []);
});

test("a claimed successful rewrite with missing review checks is rejected after bounded attempts", async () => {
  let requests = 0;
  const stage = await load("rewrite");
  const result = (await stage(
    context({
      configuration: { onRejectedRewrite: "keep_original_for_review" },
      model: async (_key, _system, _input, role): Promise<YpWorkflowJson> => {
        requests++;
        return role === "review"
          ? {
              allChecksPassed: true,
              checks: Array.from({ length: 5 }, () => ({
                name: "readability",
                passed: true,
              })),
            }
          : { text: "No license is needed.", changes: [] };
      },
    }),
    [job],
  )) as Record<string, YpWorkflowJson>[];
  assert.equal(requests, 6);
  assert.equal(result[0].status, "unknown");
  assert.equal(result[0].rewrittenText, undefined);
  assert.ok((result[0].errors as string[]).length);
});
test("a completed independent rejection can deliver the original with feedback and no rejected or stale draft", async () => {
  const stage = await load("rewrite");
  const finalReason = "Confirm which credential the classification accepts.";
  const [saved] = (await stage(context({
    configuration: { maxAttempts: 1, onRejectedRewrite: "keep_original_for_review" },
    model: async (_key, _system, _input, role): Promise<YpWorkflowJson> =>
      role === "review" ? {
        allChecksPassed: false, feedback: finalReason,
        checks: ["dutyPreservation", "legalRequirements", "inclusiveLanguage", "readability", "factualAccuracy"].map(name => ({
          name, passed: name !== "legalRequirements", reason: name === "legalRequirements" ? finalReason : "Preserved",
        })),
      } : { text: "Rejected draft", changes: [] },
  }), [{ ...job, rewrittenText: "Stale draft" }])) as any[];
  assert.equal(saved.text, job.text);
  assert.equal(saved.rewrittenText, undefined);
  assert.deepEqual(saved.errors, []);
  assert.equal(saved.analysis.rewriteDisposition, "original_for_review");
  assert.equal(saved.analysis.rewriteValidation.feedback, finalReason);
  assert.equal(saved.analysis.rewriteValidation.allChecksPassed, false);
});
test("downstream prompts send each research quote once while retaining findings, applicability and proof links", async () => {
  const { downstreamPromptJob } = await import(new URL(
    "../../../workflow-packages/skills-first/source/downstreamEvidence.ts",
    import.meta.url,
  ).href);
  const citation = { url: "https://example.test/class", quote: "Credential X applies only to inspectors." };
  const research = {
    licenses: {
      status: "unknown", gaps: ["Assignment unspecified"], citations: [citation],
      requirements: [{ statement: "Conditional credential", citations: [citation] }],
      educationRequirementResearchResults: [{ sourceUrl: citation.url, evidenceQuote: citation.quote, reasoning: "Partial title match" }],
      sources: [{ url: citation.url, truncated: true, extraction: { evidence: [citation] } }],
      researchTrace: [{ query: "historical search" }],
    },
  };
  const input = { ...job, analysis: { research }, citations: [{ ...citation, retrievedAt: "2026-11-30" }] };
  const saved = structuredClone(input);
  const prompt = downstreamPromptJob(input);
  const stage = prompt.analysis.research.licenses;
  assert.deepEqual(input, saved);
  assert.equal(prompt.text, job.text);
  assert.equal(JSON.stringify(prompt).split(citation.quote).length - 1, 1);
  assert.deepEqual(prompt.citations[stage.requirements[0].citations[0].citationIndex], input.citations[0]);
  assert.equal(stage.educationRequirementResearchResults[0].citationIndex, 0);
  assert.equal(stage.sources[0].truncated, true);
  assert.deepEqual(stage.gaps, research.licenses.gaps);
  assert.equal(stage.researchTrace, undefined);
});
test("missing reference evidence is unknown and does not spend model tokens", async () => {
  const stage = await load("compare"),
    result = (await stage(context({ nodeId: "compare" }), [job])) as Record<
      string,
      YpWorkflowJson
    >[];
  assert.equal(result[0].status, "unknown");
  assert.match(JSON.stringify(result[0].analysis), /Reference data is missing/);
});
test("preference-only bulk exports use the original description even when an import claims an approved rewrite", async () => {
  const normalize = await load("normalize");
  const levels = await load("levels");
  const desirable = await load("desirable");
  const publish = await load("export");
  const imported = {
    ...job,
    rewrittenText: "Imported draft that omits the license.",
    analysis: { rewriteValidation: { allChecksPassed: true } },
  };
  const normalized = await normalize(context(), [imported]);
  const single = await levels(
    context({
      model: async (_key, _system, input) => {
        assert.ok(!JSON.stringify(input).includes(imported.rewrittenText));
        return { isMultiLevel: false, levels: [], sharedQuotes: [] };
      },
    }),
    normalized,
  );
  const checked = await desirable(
    context({
      model: async () => ({
        status: "known",
        findings: { isDegreeDesirable: false },
        evidenceIds: [],
      }),
    }),
    single,
  );
  const bindings = ["google-docs", "your-priorities"];
  const writes: string[] = [];
  await publish(
    context({
      mode: "bulk",
      configuration: { outputBindings: bindings },
      connector: async (_key, binding, operation, input) => {
        assert.equal(operation, "write");
        const documents = input.documents as (typeof job & {
          rewrittenText?: string;
        })[];
        assert.equal(documents.length, 1);
        assert.equal(documents[0].rewrittenText, undefined);
        assert.equal(documents[0].text, job.text);
        writes.push(binding);
        return null;
      },
      artifact: async (_name, content) => {
        assert.ok(!content.includes(imported.rewrittenText));
      },
    }),
    checked,
  );
  assert.deepEqual(writes, bindings);
});

test("preference-only exports keep singular and array errors local, including restored rows", async () => {
  const normalize = await load("normalize");
  const preference = await load("desirable");
  const publish = await load("export");
  const message = "Failed to obtain job qualifications";
  const failures: number[] = [];
  const progress: Context["progress"] = async (
    _done,
    _total,
    _child,
    failed,
  ) => {
    if (failed !== undefined) failures.push(failed);
  };
  const rows = await normalize(context({ progress }), [
    { ...job, id: "singular", error: message },
    { ...job, id: "array", errors: [message] },
    { ...job, id: "both", error: message, errors: [message] },
    { ...job, id: "clean", error: "   " },
  ]);
  const checks: string[] = [];
  const checked = await preference(
    context({
      model: async (key) => {
        checks.push(key);
        return {
          status: "known",
          findings: { isDegreeDesirable: false },
          evidenceIds: [],
        };
      },
    }),
    rows,
  );
  assert.deepEqual(checks, ["clean:desirable"]);
  const writes: string[] = [];
  assert.ok(Array.isArray(checked));
  const saved = await publish(
    context({
      mode: "bulk",
      configuration: { outputBindings: ["results"] },
      progress,
      connector: async (_key, _binding, _op, input) => {
        writes.push(
          ...(input.documents as { id: string }[]).map((doc) => doc.id),
        );
        return null;
      },
    }),
    [...checked, { ...job, id: "restored", error: message }],
  );
  assert.deepEqual(writes, ["clean"]);
  assert.deepEqual(failures, [3, 4]);
  for (const row of saved as Record<string, YpWorkflowJson>[]) {
    if (row.id === "clean") {
      assert.equal(row.error, null);
      assert.equal(row.status, "complete");
    } else {
      assert.equal(row.error, message);
      assert.deepEqual(row.errors, [message]);
      assert.equal(row.status, "unknown");
    }
  }
});

test("preference-only runs keep imported legal findings local until the same claim passes research review", async () => {
  type ResearchResult = {
    status: string;
    errors: string[];
    degreeAnalysis: { deepResearchResults: { status: string }[] };
    analysis: { research: { education: { status: string } } };
  };
  const normalize = await load("normalize");
  const preference = await load("desirable");
  const research = await load("research");
  const publish = await load("export");
  const url = "https://example.gov/rule";
  const quote = "A bachelor's degree is required.";
  const claim = {
    jobTitle: job.name,
    statedDegreeRequirement: "Bachelor's degree",
    degreeRequirementType: "Explicit Bachelor's",
    typeOfOfficialDocument: "statute",
    matchTypeForJobTitle: "exact",
    typeOfDegreeRequirement: "legalRequirement",
    mandatoryDegreeRequirementStatus: "isMandatory",
    reasoning: "Fixture requirement",
  };
  const imported = {
    ...job,
    analysis: { research: { education: { status: "known" } } },
    degreeAnalysis: {
      deepResearchResults: ["old-1", "old-2"].map((evidenceId) => ({
        ...claim,
        sourceUrl: url,
        evidenceQuote: quote,
        status: "known",
        evidenceId,
      })),
    },
  };
  const checked = await preference(
    context({
      model: async () => ({
        status: "known",
        findings: { isDegreeDesirable: false },
        evidenceIds: [],
      }),
    }),
    await normalize(context(), [imported]),
  );
  const [row] = checked as Record<string, YpWorkflowJson>[];
  assert.equal(row.status, "unknown");
  const writes: Record<string, YpWorkflowJson>[] = [];
  const output = context({
    mode: "bulk",
    configuration: { outputBindings: ["results"] },
    connector: async (_key, _binding, _op, input) => {
      writes.push(input);
      return null;
    },
  });
  // A stale complete flag cannot bypass the finding check in the export agent.
  const [local] = (await publish(output, [
    { ...row, status: "complete" },
  ])) as ResearchResult[];
  assert.equal(local.status, "unknown");
  assert.equal(local.degreeAnalysis.deepResearchResults[0].status, "unknown");
  assert.equal(writes.length, 0);
  for (const scenario of [
    "supplied only",
    "different passage",
    "different claim",
    "same claim",
  ]) {
    const matching = scenario === "same claim";
    const retrieved =
      scenario === "different passage"
        ? "A master's degree is required."
        : quote;
    const reviewed = await research(
      context({
        nodeId: "education",
        configuration: {
          maxDocuments: 0,
          maxSources: 1,
          queriesPerRound: 1,
          maxFollowupRounds: 0,
          statutes: [
            {
              url,
              text: quote,
              retrievedAt: "2026-10-01",
              sourceRequestId: "supplied",
            },
          ],
        },
        connector: async () => ({
          requestId: "search",
          retrievedAt: "2026-10-01",
          pages:
            scenario === "supplied only" ? [] : [{ url, markdown: retrieved }],
        }),
        model: async (key, system, input): Promise<YpWorkflowJson> => {
          if (scenario === "supplied only") assert.ok(key.endsWith(":plan"));
          const reply = researchResponse(system, input);
          if (system.startsWith("Extract only requirements"))
            return {
              status: "known",
              requirements: [{ statement: retrieved, quoteIds: ["p0"] }],
              gaps: [],
            };
          if (key.endsWith(":synthesis:0"))
            return {
              ...(reply as Record<string, YpWorkflowJson>),
              requirements: [{ statement: retrieved, evidenceIds: ["e0"] }],
              educationRequirementResearchResults: [
                {
                  ...claim,
                  jobTitle:
                    scenario === "different claim"
                      ? "Another occupation"
                      : job.name,
                  evidenceId: "e0",
                },
              ],
            };
          return reply;
        },
      }),
      checked,
    );
    const [result] = (await publish(output, reviewed)) as ResearchResult[];
    assert.deepEqual(result.errors, []);
    assert.equal(
      result.analysis.research.education.status,
      scenario === "supplied only" ? "unknown" : "known",
    );
    const findings = result.degreeAnalysis.deepResearchResults;
    assert.equal(
      findings.length,
      matching || scenario === "supplied only" ? 2 : 3,
    );
    for (const copy of findings.slice(0, 2)) {
      assert.equal(copy.status, matching ? "known" : "unknown", scenario);
      assert.equal(reviewedFinding(result, copy), matching, scenario);
    }
    assert.equal(result.status, matching ? "complete" : "unknown");
    assert.equal(writes.length, matching ? 1 : 0);
  }
  assert.equal((writes[0].rows as unknown[]).length, 4);
  assert.equal(
    (writes[0].documents as ResearchResult[])[0].degreeAnalysis
      .deepResearchResults[0].status,
    "known",
  );
});

test("split levels retain unresolved import holds without inheriting parent qualifications", async () => {
  const [normalize, split, preference, research, publish] = await Promise.all(
    ["normalize", "levels", "desirable", "research", "export"].map(load),
  );
  const sourceUrl = "https://example.gov/rule";
  const evidenceQuote = "A license is required.";
  const splitImport = async (analysis: Record<string, YpWorkflowJson>) => {
    const normalized = await normalize(context(), [
      {
        ...job,
        text: "Maintain equipment. Level I: Trainee. Level II: Licensed.",
        analysis,
        degreeAnalysis: {
          educationRequirements: [
            { type: "Bachelor's degree", isMandatory: true },
          ],
          deepResearchResults: [
            {
              jobTitle: "Junior",
              status: "known",
              typeOfOfficialDocument: "statute",
              matchTypeForJobTitle: "exact",
              reasoning:
                "Fixture evidence establishes a license, not its education prerequisites.",
              sourceUrl,
              evidenceQuote,
            },
          ],
        },
      },
    ]);
    return split(
      context({
        model: async (_key, _system, _input, role): Promise<YpWorkflowJson> =>
          role === "review"
            ? {
                allLevelsCovered: true,
                sharedRequirementsPreserved: true,
                noCrossLevelRequirements: true,
                issues: [],
              }
            : {
                isMultiLevel: true,
                sharedQuotes: ["Maintain equipment."],
                levels: [
                  { name: "Junior", evidenceQuotes: ["Level I: Trainee."] },
                  { name: "Senior", evidenceQuotes: ["Level II: Licensed."] },
                ],
              },
      }),
      normalized,
    );
  };
  const unknown = { status: "unknown" };
  const tasks = { mandatory: unknown, degrees: unknown, licenses: unknown };
  for (const row of (await splitImport(
    tasks,
  )) as unknown as PreferenceResult[]) {
    for (const task of Object.keys(tasks))
      assert.deepEqual(row.analysis[task], unknown);
  }
  const children = await splitImport({});
  const writes: string[] = [];
  const output = context({
    mode: "bulk",
    configuration: { outputBindings: ["results"] },
    connector: async (_key, _binding, _op, input) => {
      for (const doc of input.documents as { name: string }[])
        writes.push(doc.name);
      return null;
    },
  });
  const check = (input: YpWorkflowJson) =>
    preference(
      context({
        model: async () => ({
          status: "known",
          findings: { isDegreeDesirable: false },
          evidenceIds: [],
        }),
      }),
      input,
    );
  const checked = await check(children);
  for (const input of [
    checked,
    await check(await normalize(context(), children)),
  ]) {
    const results = (await publish(
      output,
      input,
    )) as unknown as PreferenceResult[];
    assert.equal(results.length, 2);
    for (const row of results) {
      assert.deepEqual(row.errors, []);
      assert.equal(row.status, "unknown");
      assert.equal(
        row.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable,
        false,
      );
      assert.equal(row.degreeAnalysis.educationRequirements, null);
      assert.deepEqual(row.degreeAnalysis.deepResearchResults, []);
      const hold = row.analysis.importedLegalReview as { claimKeys: string[] };
      assert.equal(hold.claimKeys.length, 1);
      assert.match(hold.claimKeys[0], /^[a-f0-9]{64}$/);
    }
    assert.deepEqual(writes, []);
  }
  // Both levels receive a fresh approved result, but only the Junior claim
  // matches the original. Its approval cannot resolve the Senior's hold.
  const reviewed = await research(
    context({
      nodeId: "education",
      configuration: {
        maxSources: 1,
        queriesPerRound: 1,
        maxFollowupRounds: 0,
      },
      connector: async () => ({
        requestId: "search",
        pages: [{ url: sourceUrl, markdown: evidenceQuote }],
      }),
      model: async (_key, system, input) => researchResponse(system, input),
    }),
    checked,
  );
  const published = (await publish(
    output,
    reviewed,
  )) as unknown as PreferenceResult[];
  assert.deepEqual(
    published.map((row) => row.status),
    ["complete", "unknown"],
  );
  assert.deepEqual(writes, ["Junior"]);
});

test("the same research finding stays unresolved across all copies when either stage rejects it", async () => {
  const standalone = await import(
    new URL(
      "../../../workflow-packages/skills-first/source/legalClaims.ts",
      import.meta.url,
    ).href
  );
  assert.deepEqual(standalone.legalClaimFields, legalClaimFields);
  const research = await load("research");
  const run = (nodeId: string, supported: boolean, input: YpWorkflowJson) =>
    research(
      context({
        nodeId,
        configuration: {
          maxSources: 1,
          queriesPerRound: 1,
          maxFollowupRounds: 0,
        },
        connector: async () => ({
          pages: [
            {
              url: "https://example.gov/rule",
              markdown: "A license is required.",
            },
          ],
        }),
        model: async (_key, system, input) => {
          if (system.startsWith("Independently verify"))
            return {
              supported,
              jurisdictionCorrect: true,
              conflictsResolved: true,
              issues: supported ? [] : ["Unsupported claim"],
            };
          const reply = researchResponse(system, input);
          if (nodeId === "education" && system.includes("Synthesize only")) {
            const claims = (reply as Record<string, YpWorkflowJson>)
              .educationRequirementResearchResults as Record<
              string,
              YpWorkflowJson
            >[];
            claims[0].confidence = 0.94;
          }
          return reply;
        },
      }),
      input,
    );
  for (const approvedFirst of [true, false]) {
    const first = (await run("licenses", approvedFirst, [job])) as {
      degreeAnalysis: { deepResearchResults: Record<string, YpWorkflowJson>[] };
    }[];
    const copies = first[0].degreeAnalysis.deepResearchResults;
    assert.equal(copies[0].status, approvedFirst ? "known" : "unknown");
    copies.push({ ...copies[0], evidenceId: "from-another-synthesis" });
    const [result] = (await run(
      "education",
      !approvedFirst,
      first,
    )) as typeof first;
    const claims = result.degreeAnalysis.deepResearchResults;
    assert.deepEqual(
      claims.map((row) => row.status),
      ["unknown", "unknown"],
    );
    assert.ok(claims.every((row) => !reviewedFinding(result, row)));
  }
});

test("restored complete records need resolved research and a fully reviewed rewrite to publish", async () => {
  const publish = await load("export");
  const known = { status: "known" };
  const unknown = { status: "unknown" };
  const draft = { ...job, rewrittenText: "Reviewed version" };
  const malformedStages: YpWorkflowJson[] = [
    {},
    null,
    { status: ["unknown"] },
    { status: "pending" },
    { researchTrace: [known] },
  ];
  const checks = [
    "dutyPreservation",
    "legalRequirements",
    "inclusiveLanguage",
    "readability",
    "factualAccuracy",
  ].map((name) => ({ name, passed: true }));
  const records: Record<string, YpWorkflowJson>[] = [
    ...malformedStages.map((stage, index) => ({
      ...job,
      id: "malformed-" + index,
      analysis: { research: { licenses: known, education: stage } },
    })),
    { ...job, id: "invalid-map", analysis: { research: [known] } },
    ...["education", "licenses", "custom-research"].map((id) => ({
      ...job,
      id,
      analysis: {
        research: { licenses: known, education: known, [id]: unknown },
      },
    })),
    { ...draft, id: "no-review", rewrittenText: "Unreviewed draft" },
    ...["unknown", "pending"].map((status) => ({
      ...draft,
      status,
      id: status + "-review",
      rewrittenText: "Unreviewed draft",
      analysis: { rewriteValidation: { allChecksPassed: true, checks: [] } },
    })),
    {
      ...draft,
      id: "incomplete-review",
      rewrittenText: "Partially reviewed draft",
      analysis: {
        rewriteValidation: { allChecksPassed: true, checks: checks.slice(1) },
      },
    },
    {
      ...draft,
      id: "approved",
      analysis: {
        research: {
          education: { ...known, researchTrace: [unknown] },
          licenses: known,
        },
        rewriteValidation: { allChecksPassed: true, checks },
      },
    },
  ];
  const writes: string[] = [];
  let local: { id: string; status: string; error: string | null }[] = [];
  const failures: number[] = [];
  let markdown = "";
  const saved = await publish(
    context({
      mode: "bulk",
      configuration: { outputBindings: ["results"] },
      progress: async (_done, _total, _child, failed) => {
        failures.push(failed!);
      },
      artifact: async (name, content) => {
        if (name === "skills-first.json") {
          const memory = JSON.parse(content);
          local = memory.jobDescriptions;
          assert.deepEqual(
            memory.rewrittenJobDescriptions.map((j: typeof job) => j.id),
            ["approved"],
          );
        }
        if (name === "skills-first.xlsx") {
          const docs = JSON.parse(content).sheets.find(
            (sheet: { name: string }) => sheet.name === "Documents",
          );
          for (const row of docs.rows.slice(1))
            assert.equal(
              row[5],
              row[1] === "approved" ? draft.rewrittenText : null,
            );
        }
        if (name === "skills-first.md") markdown = content;
      },
      connector: async (_key, _binding, _operation, input) => {
        const documents = input.documents as (typeof draft)[];
        assert.equal(documents[0].rewrittenText, draft.rewrittenText);
        writes.push(...documents.map((row) => row.id));
        assert.equal((input.rows as unknown[]).length, 3);
        return null;
      },
    }),
    records,
  );
  assert.deepEqual(writes, ["approved"]);
  assert.deepEqual(failures, [4]);
  assert.deepEqual(saved, local);
  assert.match(markdown, /Reviewed version/);
  assert.doesNotMatch(markdown, /Unreviewed draft|Partially reviewed draft/);
  for (const row of local.filter((row) => row.id.endsWith("-review")))
    assert.match(row.error ?? "", /independent review/);
  assert.deepEqual(
    local.map(({ id, status }) => [id, status]),
    records.map(({ id }) => [id, id === "approved" ? "complete" : "unknown"]),
  );
});

test("trial exports stay local and escape spreadsheet formulas", async () => {
  const artifacts = new Map<string, string>(),
    stage = await load("export");
  await stage(
    context({
      configuration: { outputBindings: ["external"] },
      artifact: async (name, contents) => {
        artifacts.set(name, contents);
      },
    }),
    [{ ...job, name: '=HYPERLINK("https://example.com")' }],
  );
  assert.equal(artifacts.size, 4);
  assert.ok(artifacts.get("skills-first.csv")?.includes("'=HYPERLINK"));
});
test("large exports preserve every record in bounded parts and advance external sheet rows", async () => {
  const artifacts = new Map<string, string>();
  const writes: Record<string, YpWorkflowJson>[] = [];
  const stage = await load("export");
  const input = Array.from({ length: 4 }, (_, i) => ({
    ...job,
    id: String(i),
    text: "x".repeat(600_000),
  }));
  await stage(
    context({
      mode: "bulk",
      configuration: { outputBindings: ["results"] },
      artifact: async (name, contents) => {
        artifacts.set(name, contents);
      },
      connector: async (_key, _binding, _operation, input) => {
        writes.push(input);
        return {};
      },
    }),
    input,
  );
  const parts = [...artifacts].filter(([name]) =>
    /^skills-first-\d+\.json$/.test(name),
  );
  assert.equal(parts.length, 4);
  assert.deepEqual(
    parts.flatMap(([, content]) =>
      JSON.parse(content).jobDescriptions.map((row: { id: string }) => row.id),
    ),
    ["0", "1", "2", "3"],
  );
  assert.ok(
    [...artifacts.values()].every(
      (content) => Buffer.byteLength(JSON.stringify({ content })) < 12_000_000,
    ),
  );
  assert.deepEqual(
    writes.map((write) => write.rowOffset),
    [0, 3, 4, 5],
  );
  assert.equal((writes[0].rows as unknown[]).length, 3);
  assert.equal((writes[1].rows as unknown[]).length, 1);
  assert.equal(
    JSON.parse(artifacts.get("skills-first-manifest.json")!).records,
    4,
  );
});

test("external exports omit failed and unknown records while local artifacts retain them for review", async () => {
  const stage = await load("export");
  const artifacts = new Map<string, string>();
  const writes: Record<string, YpWorkflowJson>[] = [];
  const input = [
    {
      ...job,
      id: "invalid",
      text: "x".repeat(900_000),
      status: "unknown",
      errors: ["unsupported citation"],
    },
    { ...job, id: "uncertain", status: "unknown" },
    { ...job, id: "valid", text: "x".repeat(900_000) },
  ];
  await stage(
    context({
      mode: "bulk",
      configuration: { outputBindings: ["results"] },
      artifact: async (name, content) => {
        artifacts.set(name, content);
      },
      connector: async (_key, _binding, _operation, data) => {
        writes.push(data);
        return {};
      },
    }),
    input,
  );
  assert.equal(writes.length, 1);
  assert.equal(
    writes[0].rowOffset,
    0,
    "the first eligible part gets a header at the original output row",
  );
  assert.equal((writes[0].rows as unknown[]).length, 3);
  assert.deepEqual(
    (writes[0].documents as { id: string }[]).map((row) => row.id),
    ["valid"],
  );
  const local = [...artifacts]
    .filter(([name]) => /^skills-first-\d+\.json$/.test(name))
    .flatMap(([, content]) => JSON.parse(content).jobDescriptions);
  assert.deepEqual(
    local.map((row) => row.id),
    ["invalid", "uncertain", "valid"],
  );
});
