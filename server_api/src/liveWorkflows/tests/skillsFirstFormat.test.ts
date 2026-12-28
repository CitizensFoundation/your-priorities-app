import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { Ajv } from "ajv";
import { parse } from "csv-parse/sync";
import { loadAgent } from "./skillsFirstFixture.js";
import { analysisResponse } from "./analysisFixture.js";
import { parseInput } from "../runner/inputs.js";
import { renderWorkbook, WORKBOOK_SPEC_CONTENT_TYPE } from "../workbooks.js";
import { verifySkillsFirstValues } from "./manual/skillsFirstValues.js";
import { stableRequestId } from "../runner/socketClient.js";
import type { UsageReservation } from "../budget.js";
import type { Context } from "../runner/run.js";

const source = new URL(
  "../../../workflow-packages/skills-first/",
  import.meta.url,
);
const { canonicalJob, skillsFirstMemory, consistencyKeys } = await import(
  new URL("source/memory.ts", source).href
);
const { workbook: tableWorkbook } = await import(
  new URL("source/workbook.ts", source).href
);
const { reviewedLicenseComparisons, licenseComparison } = await import(
  new URL("source/licenseComparisons.ts", source).href
);
const normalize = await loadAgent("normalize"),
  analyze = await loadAgent("analysis"),
  exportResults = await loadAgent("export");
const context = (overrides: Partial<Context> = {}): Context => ({
  nodeId: "test",
  mode: "trial",
  configuration: {},
  model: async () => {
    throw new Error("Unexpected model call");
  },
  connector: async () => {
    throw new Error("Unexpected connector call");
  },
  checkpoint: async () => {},
  restore: async () => undefined,
  progress: async () => {},
  cancelled: async () => false,
  artifact: async () => {},
  ...overrides,
});
const description =
  "A bachelor's degree is required. A surveyor license is required. Maintain survey records.";
const base = {
  id: "row-one",
  titleCode: "00042",
  name: "Surveyor",
  text: description,
  originalText: description,
  source: "upload-1",
  jurisdiction: "Idaho, USA",
  status: "complete",
  analysis: {},
  citations: [],
  errors: [],
};
const referenceHeaders = [
  "Unique ID",
  ..."agentId|titleCode|variant|classOfService|workWeek|bargainUnit|classCode|salaryRange|workMonth|deptCode|url|name|classification|error|multiLevelJob|cscRevised|notes|mainCategory|subCategory|needsCollegeDegree|maximumDegreeRequirement|includesMultipleJobLevelsWithDifferentEducationalRequirements|educationRequirements|isDegreeMandatory|isDegreeDesirable|hasAlternativeQualifications|alternativeQualifications|multipleQualificationPaths|isDegreeAbsolutelyRequired|substitutionPossible|degreeRequirementExplanation|bothTrueExplanation|bothFalseExplanation|isLicenseRequired|licenseType|licenseDescription|issuingAuthority|includesDegreeRequirement|barriersToNonDegreeApplicants|cscRevisedConsistency|requiredAlternativeExplanationConsistency|barriersToNonDegreeApplicantsConsistency|licenseIncludesDegreeRequirementConsistency|alternativesIfTrueConsistency|degreeMandatoryConsistency|alternativeQualificationsConsistency|educationRequirementsConsistency|needsCollegeDegreeConsistency|difficultPassages|readabilityLevel|fleschKincaidGrade|validationScore".split(
    "|",
  ),
  ..."Skills First Licence Type|Matchin WVU Profession|WVU Education Requirement|DR Education Requirement|DR result is likely Matching to WVU |Explanation DR compared to WVU|Manual Minimum Education Req.|Combined Manual & DR|DR Vs Manual Matching|WVU VS Deepresearch requiring manual review|Recommended Action|Source link|Notes".split(
    "|",
  ),
  ..."Job Title|Stated Degree Requirement|Degree Requirement Type|Type Of Official Document|Match Type For Job Title|Type Of Degree Requirement|Mandatory Degree Requirement Status|Reasoning|Source Url|Title Code".split(
    "|",
  ),
];

test("analysis populates the original nested memory and validates extended responses without extra model calls", async () => {
  const normalized = await normalize(context(), [
    {
      ...base,
      variant: "B",
      metadata: { "Class Code": "00042", Qualifications: description },
    },
  ]);
  const calls: string[] = [];
  const usage: UsageReservation[] = [];
  const output = await analyze(
    context({
      model: async (key, _prompt, input) => {
        const task = key.split(":").at(-1)!;
        calls.push(task);
        assert.equal(
          (input as Record<string, YpWorkflowJson>).metadata,
          undefined,
          "Whole-parent metadata must not leak into child prompts",
        );
        const reply = analysisResponse(task, description) as {
          findings: Record<string, YpWorkflowJson>;
        } & Record<string, YpWorkflowJson>;
        if (task === "degrees")
          reply.findings = {
            needsCollegeDegree: true,
            maximumDegreeRequirement: "Bachelor's degree",
            includesMultipleJobLevelsWithDifferentEducationalRequirements: false,
            educationRequirements: [
              {
                type: "Bachelor's degree",
                isMandatory: true,
                requirementStatus: "mandatory",
                evidenceQuote: "A bachelor's degree is required.",
              },
            ],
          };
        if (task === "mandatory")
          reply.findings = {
            isDegreeMandatory: true,
            hasAlternativeQualifications: false,
            alternativeQualifications: [],
            multipleQualificationPaths: false,
            isDegreeAbsolutelyRequired: true,
            substitutionPossible: false,
            degreePreferenceQuote: null,
            mandatoryStatusExplanations: {
              degreeRequirementExplanation:
                "The source explicitly requires a degree.",
              bothTrueExplanation: null,
              bothFalseExplanation: null,
            },
          };
        if (task === "licenses")
          reply.findings = {
            isLicenseRequired: true,
            licenseType: "Surveyor",
            licenseDescription: "A surveyor license is required.",
            issuingAuthority: null,
            includesDegreeRequirement: null,
          };
        if (task === "consistency")
          reply.findings = {
            validationChecks: Object.fromEntries(
              consistencyKeys.map((key: string, index: number) => [
                key,
                index === 0 ? "n/a" : index === 1 ? "fail" : "pass",
              ]),
            ),
          };
        if (task === "readingLevel")
          reply.findings = {
            readabilityLevel: "High School",
            readabilityLevelExplanation: "Estimated from the wording.",
            difficultPassages: [
              "A bachelor's degree is required.",
              "Maintain survey records.",
            ],
            readingLevelMatchesDegreeRequirement: true,
          };
        usage.push({
          id: stableRequestId(`format-test:analyze:${key}`),
          runId: "format-test",
          nodeId: "analyze",
          fingerprint: "fixture",
          status: "settled",
          maximumMicros: 1,
          actualMicros: 1,
          result: { content: JSON.stringify(reply) },
          description: task,
          createdAt: new Date(0).toISOString(),
        });
        return reply;
      },
    }),
    normalized,
  );
  assert.equal(calls.length, 7);
  const job = (output as unknown as YpSkillsFirstJobDescription[])[0];
  assert.equal(
    job.degreeAnalysis.professionalLicenseRequirement.licenseType,
    "Surveyor",
  );
  assert.equal(
    job.degreeAnalysis.professionalLicenseRequirement.includesDegreeRequirement,
    null,
  );
  assert.equal(
    job.degreeAnalysis.degreeRequirementStatus.isDegreeMandatory,
    true,
  );
  assert.equal(
    job.degreeAnalysis.mandatoryStatusExplanations.bothTrueExplanation,
    null,
  );
  assert.equal(
    job.readingLevelGradeAnalysis.readabilityLevelExplanation,
    "Estimated from the wording.",
  );
  assert.equal(
    job.validationScore,
    7,
    "Only pass contributes to the original nine-check score",
  );
  assert.equal(job.titleCode, "00042");
  assert.equal(job.variant, "B");
  assert.ok(
    Number.isFinite(job.readabilityAnalysisTextTSNPM.fleschKincaidGrade),
  );
  const validate = new Ajv({ allowUnionTypes: true }).compile(
    JSON.parse(await readFile(new URL("schemas/output.json", source), "utf8")),
  );
  assert.equal(validate(output), true, JSON.stringify(validate.errors));
  const artifacts = new Map<string, string>();
  const records = await exportResults(
    context({
      artifact: async (name, content) => {
        artifacts.set(name, content);
      },
    }),
    output,
  );
  const verificationInput = {
    runId: "format-test",
    records: records as unknown as Record<string, unknown>[],
    usage,
    memory: JSON.parse(artifacts.get("skills-first.json")!),
    csv: Buffer.from(artifacts.get("skills-first.csv")!),
    xlsx: await renderWorkbook(artifacts.get("skills-first.xlsx")!),
  };
  const verified = await verifySkillsFirstValues(verificationInput);
  assert.equal(
    verified.passed,
    true,
    JSON.stringify(verified.missingOrChangedValues),
  );
  assert.equal(verified.rawResponses, 7);
  const [first, ...others] = usage;
  const replacement = { ...first, id: "replacement", replacesRequestId: first.id };
  const original = {
    ...first, status: "unknown" as const, result: undefined,
    actualMicros: undefined, replacementRequestId: replacement.id,
  };
  // A cancelled trial, a different export part and a rewrite can all leave
  // authorized replacements that were never dispatched.
  const unrelated = [
    ["cancelled", "analyze", base.id, first.description],
    [first.runId, "analyze", "other-row", first.description],
    [first.runId, "rewrite", base.id, "rewrite"],
  ].map(([runId, nodeId, recordId, task]) => ({
    ...original,
    id: stableRequestId(`${runId}:${nodeId}:${recordId}:${task}`),
    runId,
    nodeId,
    recordId,
    replacementRequestId: `undispatched-${runId}-${nodeId}`,
  }));
  const scoped = await verifySkillsFirstValues({
    ...verificationInput, usage: [...unrelated, ...usage],
  });
  assert.deepEqual(scoped.missingOrChangedValues, []);
  assert.equal(scoped.rawResponses, 7);
  const reconciled = { ...first, replacementRequestId: replacement.id };
  const recovered = await verifySkillsFirstValues({
    ...verificationInput,
    usage: [reconciled, ...others],
  });
  assert.deepEqual(recovered.missingOrChangedValues, []);
  assert.equal(recovered.rawResponses, 7);
  const late = await verifySkillsFirstValues({
    ...verificationInput,
    usage: [{ ...reconciled, result: { content: "{}" } }, replacement, ...others],
  });
  assert.deepEqual(late.missingOrChangedValues, []);
  assert.equal(late.rawResponses, 7);
  const replay = await verifySkillsFirstValues({
    ...verificationInput,
    runId: "rerun",
    analysisRunId: first.runId,
    usage: [original, replacement, ...others, ...unrelated],
  });
  assert.equal(replay.passed, true);
  assert.equal(replay.rawResponses, 7);
  const incomplete = {
    ...(first.result as { content: string }),
    incompleteReason: "max_output_tokens",
  };
  // Even syntactically complete JSON cannot support findings when the gateway
  // rejected that response. An older original cannot supersede a replacement.
  for (const receipts of [
    [{ ...first, result: incomplete }],
    [reconciled, { ...replacement, result: incomplete }],
    [original, { ...replacement, result: null }],
  ]) {
    const rejected = await verifySkillsFirstValues({
      ...verificationInput,
      runId: "rerun",
      analysisRunId: first.runId,
      usage: [...receipts, ...others],
    });
    assert.equal(rejected.passed, false);
    assert.equal(rejected.rawResponses, 6);
    assert.ok(rejected.missingOrChangedValues.some(
      (issue) => issue.field === (receipts.length > 1
        ? "modelReplacement.verified"
        : `analysis.${first.description}.completedResponse`),
    ));
  }
  const missing = await verifySkillsFirstValues({
    ...verificationInput,
    runId: "rerun",
    analysisRunId: first.runId,
    usage: [original, ...others],
  });
  assert.ok(missing.missingOrChangedValues.some(
    (issue) => issue.field === "modelReplacement.verified",
  ));
  const mismatch = await verifySkillsFirstValues({
    ...verificationInput,
    usage: [original, { ...replacement, fingerprint: "changed" }, ...others],
  });
  assert.equal(mismatch.passed, false);
  assert.match(
    artifacts.get("skills-first.md")!,
    /7 passed · 1 failed · 1 not applicable/,
  );
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(
    verificationInput.xlsx as unknown as Parameters<typeof book.xlsx.load>[0],
  );
  assert.equal(book.worksheets[0].name, "Validation summary");
  assert.equal(
    book.worksheets[0].getCell("E2").value,
    "7 passed · 1 failed · 1 not applicable",
  );
  assert.equal(
    book.getWorksheet("merged (master + legal)")!.getCell("BA3").value,
    7,
  );
  assert.deepEqual(
    verified.excelLineEndingNormalizations.map((entry) => entry.field),
    ["xlsx.difficultPassages"],
  );
  const damaged = structuredClone(verificationInput.memory);
  damaged.jobDescriptions[0].degreeAnalysis.degreeRequirementStatus.isDegreeMandatory =
    null;
  const caught = await verifySkillsFirstValues({
    ...verificationInput,
    memory: damaged,
  });
  assert.equal(caught.passed, false);
  assert.ok(
    caught.missingOrChangedValues.some(
      (issue) => issue.field === "xlsx.isDegreeMandatory",
    ),
  );
  assert.ok(
    caught.missingOrChangedValues.some((issue) =>
      issue.field.includes("mandatory.isDegreeMandatory→"),
    ),
  );
  const invalid = await analyze(
    context({
      configuration: { tasks: ["licenses"] },
      model: async () => ({
        status: "known",
        evidence: [description],
        findings: { isLicenseRequired: true },
      }),
    }),
    normalized,
  );
  assert.match(JSON.stringify(invalid), /Missing licenses finding/);
});

test("a later invalid response preserves checked analysis, calculated readability and errors through Excel", async () => {
  for (const invalidJson of [false, true]) {
    const normalized = await normalize(context(), [base]);
    const output = await analyze(
      context({
        configuration: { tasks: ["degrees", "licenses"] },
        model: async (key) => {
          if (key.endsWith(":degrees"))
            return analysisResponse("degrees", description);
          if (invalidJson)
            throw Object.assign(new Error("Invalid JSON"), {
              code: "record_invalid",
            });
          return {
            status: "known",
            findings: { isLicenseRequired: true },
            evidence: [description],
          };
        },
      }),
      normalized,
    );
    const job = (output as any[])[0];
    assert.ok(job.analysis.degrees);
    assert.equal(job.analysis.licenses, undefined);
    assert.equal(job.analysis.rejectedAnalysis.task, "licenses");
    assert.equal(
      job.degreeAnalysis.professionalLicenseRequirement.isLicenseRequired,
      null,
    );
    assert.equal(job.status, "unknown");
    assert.equal(job.errors.length, 1);
    assert.ok(
      Number.isFinite(job.readabilityAnalysisTextTSNPM.fleschKincaidGrade),
    );
    const memory = skillsFirstMemory([job]);
    assert.equal(memory.llmErrors.length, 1);
    assert.match(memory.llmErrors[0], /row-one/);
    const table = tableWorkbook(memory);
    const details = table.sheets.find(
      (sheet: any) => sheet.name === "Review and provenance",
    );
    assert.deepEqual(JSON.parse(details.rows[1][9]), job.analysis);
  }
});

test("normalization and preference-only analysis never promote an unknown imported license", async () => {
  const desirable = await loadAgent("desirable");
  for (const answer of [true, false]) {
    const imported = {
      ...base,
      analysis: {
        licenses: { status: "unknown", findings: { isLicenseRequired: answer } },
        degrees: { status: "unknown" },
      },
      degreeAnalysis: {
        professionalLicenseRequirement: { isLicenseRequired: answer, licenseType: "Surveyor" },
        educationRequirements: [{type:"Bachelor's degree",isMandatory:true,evidenceQuote:description}],
      },
    };
    const normalized = await normalize(context(), [imported]);
    const preferred = await desirable(context({
      model: async () => ({status:"known", findings:{isDegreeDesirable:false}, evidenceIds:[]}),
    }), normalized);
    for (const rows of [normalized, preferred]) {
      const job = skillsFirstMemory(rows).jobDescriptions[0];
      assert.equal(job.degreeAnalysis.professionalLicenseRequirement.isLicenseRequired, null);
      assert.equal(job.degreeAnalysis.professionalLicenseRequirement.licenseType, "Surveyor");
      assert.equal(job.analysis.degrees.status, "unknown");
      assert.equal(job.degreeAnalysis.educationRequirements[0].evidenceQuote, description);
    }
    assert.equal(skillsFirstMemory(preferred).jobDescriptions[0].degreeAnalysis.degreeRequirementStatus.isDegreeDesirable, false);
  }
});

test("preference-only runs keep unresolved imports local and preserve proposed mandatory answers for review", async () => {
  const desirable = await loadAgent("desirable");
  const imported = [true, false].map((answer) => ({
    ...base,
    id: "proposal-" + answer,
    analysis: { mandatory: { status: "unknown" } },
    degreeAnalysis: {
      degreeRequirementStatus: {
        isDegreeMandatory: answer,
        isDegreeAbsolutelyRequired: answer,
        hasAlternativeQualifications: !answer,
      },
    },
  }));
  const normalized = await normalize(context(), [
    ...imported,
    { ...base, id: "degree", analysis: { degrees: { status: "unknown" } } },
    { ...base, id: "license", analysis: { licenses: { status: "unknown" } } },
    base,
  ]);
  const preferred = await desirable(
    context({
      model: async () => ({
        status: "known",
        findings: { isDegreeDesirable: false },
        evidenceIds: [],
      }),
    }),
    normalized,
  );
  const jobs = skillsFirstMemory(preferred).jobDescriptions;
  assert.deepEqual(
    jobs.map((job: { status: string }) => job.status),
    ["unknown", "unknown", "unknown", "unknown", "complete"],
  );
  // Even a stale completion flag on a restored checkpoint must not permit a write.
  jobs[2].status = "complete";
  const sent: string[] = [];
  const artifacts = new Map<string, string>();
  await exportResults(
    context({
      mode: "bulk",
      configuration: { outputBindings: ["external"] },
      connector: async (_key, _binding, _operation, input) => {
        sent.push(
          ...(input.documents as { id: string }[]).map((job) => job.id),
        );
        return null;
      },
      artifact: async (name, content) => {
        artifacts.set(name, content);
      },
    }),
    jobs,
  );
  assert.deepEqual(sent, [base.id]);
  const local = JSON.parse(artifacts.get("skills-first.json")!).jobDescriptions;
  const csv = parse(artifacts.get("skills-first.csv")!) as string[][];
  assert.equal(local.length, 5);
  assert.equal(local[2].status, "unknown");
  const sheets = JSON.parse(artifacts.get("skills-first.xlsx")!).sheets;
  const master = sheets.find(
    (s: { name: string }) => s.name === "Master sheet old",
  ).rows;
  const review = sheets.find(
    (s: { name: string }) => s.name === "Review and provenance",
  ).rows;
  for (const [i, answer] of [true, false].entries()) {
    const record = local[i];
    assert.equal(record.analysis.mandatory.status, "unknown");
    assert.deepEqual(
      JSON.parse(review[i + 1][9]).importedMandatoryProposal,
      record.analysis.importedMandatoryProposal,
    );
    for (const field of ["isDegreeMandatory", "isDegreeAbsolutelyRequired"]) {
      assert.equal(record.degreeAnalysis.degreeRequirementStatus[field], null);
      assert.equal(record.analysis.importedMandatoryProposal[field], answer);
      assert.equal(csv[i + 2][csv[1].indexOf(field)], "");
      assert.equal(master[i + 2][master[1].indexOf(field)], null);
    }
    assert.equal(
      record.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable,
      false,
    );
    assert.equal(
      record.degreeAnalysis.degreeRequirementStatus
        .hasAlternativeQualifications,
      null,
    );
  }
  const reimported = await normalize(context(), [local[1]]);
  const reassessed = await analyze(
    context({
      configuration: { tasks: ["mandatory"] },
      model: async (_key, _prompt, input) => {
        assert.ok(!JSON.stringify(input).includes("importedMandatoryProposal"));
        const response = analysisResponse("mandatory", description) as {
          findings: Record<string, boolean>;
        };
        response.findings.isDegreeMandatory = true;
        response.findings.isDegreeAbsolutelyRequired = true;
        return response;
      },
    }),
    reimported,
  );
  const reviewed = skillsFirstMemory(reassessed).jobDescriptions[0];
  assert.equal(reviewed.status, "complete");
  assert.equal(
    reviewed.degreeAnalysis.degreeRequirementStatus.isDegreeAbsolutelyRequired,
    true,
  );
  assert.equal(
    reviewed.analysis.importedMandatoryProposal.isDegreeAbsolutelyRequired,
    false,
  );
});

test("re-export keeps rejected Q2a evidence blank and preserves the mandatory review", async () => {
  const desirable = await loadAgent("desirable");
  const mandatory = {status:"known",findings:{degreePreferenceQuote:description, isDegreeAbsolutelyRequired:true}};
  const rejected = await desirable(context({
    nodeId:"desirable",
    model: async () => ({status:"known", findings:{isDegreeDesirable:true}, evidenceIds:[]}),
  }), [{...base, analysis:{mandatory}}]);
  const saved = skillsFirstMemory(rejected);
  const reexport = skillsFirstMemory(saved.jobDescriptions);
  for(const memory of [saved,reexport]) {
    const job = memory.jobDescriptions[0];
    assert.equal(job.analysis.rejectedAnalysis.task, "desirable");
    assert.deepEqual(job.analysis.mandatory, mandatory);
    assert.equal(job.degreeAnalysis.degreeRequirementStatus.isDegreeAbsolutelyRequired,true);
    assert.equal(job.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable,null);
    assert.equal(job.degreeAnalysis.degreePreferenceQuote,null);
    const docs = tableWorkbook(memory).sheets.find((s:{name:string})=>s.name==="Documents");
    assert.equal(docs.rows[1][6], null);
  }
});

test("memory and workbook accept only fully reviewed rewrites even before export records errors", () => {
  const checks = [
    "dutyPreservation",
    "legalRequirements",
    "inclusiveLanguage",
    "readability",
    "factualAccuracy",
  ].map((name) => ({ name, passed: true }));
  const jobs = ["pending", "unknown", "unknown"].map((status, index) => ({
    ...base,
    id: String(index),
    status,
    rewrittenText: "draft-" + index,
    analysis: {
      rewriteValidation: {
        allChecksPassed: true,
        checks: index === 2 ? checks : checks.slice(1),
      },
    },
  }));
  const saved = skillsFirstMemory(jobs);
  assert.deepEqual(
    saved.rewrittenJobDescriptions.map((job: { id: string }) => job.id),
    ["2"],
  );
  const documents = tableWorkbook(saved).sheets.find(
    (sheet: { name: string }) => sheet.name === "Documents",
  );
  assert.deepEqual(
    documents.rows.slice(1).map((row: unknown[]) => row[5]),
    [null, null, "draft-2"],
  );
});

test("the export verifier requires a blank decision and quote when Q2a rejects an earlier preference", async () => {
  const desirable = await loadAgent("desirable");
  const text = "A bachelor's degree is preferred.";
  const mandatory = analysisResponse("mandatory", text) as {
    findings: Record<string, YpWorkflowJson>;
  };
  mandatory.findings.degreePreferenceQuote = text;
  const proposed = {
    status: "known",
    findings: { isDegreeDesirable: true },
    evidenceIds: [],
  };
  const analyzed = await analyze(
    context({
      configuration: { tasks: ["mandatory"] },
      model: async () => mandatory,
    }),
    [{ ...base, text, originalText: text }],
  );
  const rejected = await desirable(
    context({ nodeId: "desirable", model: async () => proposed }),
    analyzed,
  );
  const artifacts = new Map<string, string>();
  const records = await exportResults(
    context({
      artifact: async (name, content) => {
        artifacts.set(name, content);
      },
    }),
    rejected,
  );
  const runId = "rejected-preference";
  const usage: UsageReservation[] = [
    ["analyze", "mandatory", mandatory],
    ["desirable", "desirable", proposed],
  ].map(([nodeId, task, reply]) => ({
    id: stableRequestId([runId, nodeId, base.id, task].join(":")),
    runId,
    nodeId: String(nodeId),
    fingerprint: "fixture",
    status: "settled",
    maximumMicros: 1,
    actualMicros: 1,
    result: { content: JSON.stringify(reply) },
    description: String(task),
    createdAt: new Date(0).toISOString(),
  }));
  const input = {
    runId,
    usage,
    records: records as Record<string, unknown>[],
    memory: JSON.parse(artifacts.get("skills-first.json")!),
    csv: Buffer.from(artifacts.get("skills-first.csv")!),
    xlsx: await renderWorkbook(artifacts.get("skills-first.xlsx")!),
  };
  const row = input.memory.jobDescriptions[0];
  assert.equal(row.analysis.mandatory.findings.degreePreferenceQuote, text);
  assert.equal(row.analysis.rejectedAnalysis.task, "desirable");
  const verified = await verifySkillsFirstValues(input);
  assert.ok(verified.passed, JSON.stringify(verified.missingOrChangedValues));
  assert.equal(verified.rawResponses, 2);
  row.degreeAnalysis.degreePreferenceQuote = text;
  row.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable = false;
  const invalid = await verifySkillsFirstValues(input);
  for (const field of [
    "degreeAnalysis.degreePreferenceQuote",
    "degreeAnalysis.degreeRequirementStatus.isDegreeDesirable",
  ])
    assert.ok(
      invalid.missingOrChangedValues.some(
        (issue) => issue.field === field && issue.expected === null,
      ),
      field,
    );
});

test("Q2a keeps nonadjacent source passages separate in memory and the Documents sheet", async () => {
  const passages = ["Preferred qualifications:", "  A master's degree."];
  const text = [passages[0], "Field experience.", passages[1]].join("\r\n");
  const desirable = await loadAgent("desirable");
  const jobs = await desirable(
    context({
      nodeId: "desirable",
      model: async () => ({
        status: "known",
        findings: { isDegreeDesirable: true },
        evidenceIds: ["p0", "p2"],
      }),
    }),
    [{ ...base, text, originalText: text }],
  );
  const memory = skillsFirstMemory(jobs);
  const saved = memory.jobDescriptions[0];
  assert.deepEqual(saved.analysis.desirable.evidence, passages);
  assert.equal(saved.degreeAnalysis.degreePreferenceQuote, passages[0]);
  for (const value of [true, false]) {
    const imported = structuredClone(saved);
    imported.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable = value;
    const fresh = skillsFirstMemory(await normalize(context(), [imported])).jobDescriptions[0];
    assert.deepEqual(fresh.analysis, {});
    assert.equal(fresh.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable, null);
    assert.equal(fresh.degreeAnalysis.degreePreferenceQuote, null);
  }
  const reexport = skillsFirstMemory([saved]).jobDescriptions[0];
  assert.equal(reexport.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable, true);
  assert.deepEqual(reexport.analysis.desirable.evidence, passages);
  assert.equal(reexport.degreeAnalysis.degreePreferenceQuote, passages[0]);
  const book = new ExcelJS.Workbook();
  const bytes = await renderWorkbook(JSON.stringify(tableWorkbook(memory)));
  await book.xlsx.load(bytes as unknown as Parameters<typeof book.xlsx.load>[0]);
  const docs = book.getWorksheet("Documents")!;
  assert.equal(docs.getCell("G2").value, passages[0]);
  assert.equal(docs.getCell("Q1").value, "Degree preference quote 2");
  assert.equal(docs.getCell("Q2").value, passages[1]);
  assert.equal(book.getWorksheet("merged (master + legal)")!.getRow(2).cellCount, 76);
});

test("validation summaries preserve unknown and missing checks without changing the partner table", async () => {
  const makeJob = (id: string, values: (string | null)[]) =>
    canonicalJob({
      ...base,
      id,
      analysis: {
        consistency: {
          findings: {
            validationChecks: Object.fromEntries(
              consistencyKeys.map((key: string, i: number) => [
                key,
                values[i] ?? null,
              ]),
            ),
          },
        },
      },
    });
  const memory = skillsFirstMemory([
    makeJob("all-applicable-pass", ["n/a", "n/a", ...Array(7).fill("pass")]),
    makeJob("partial", ["pass", "fail", "n/a", "unknown"]),
    makeJob("unchecked", []),
  ]);
  const book = new ExcelJS.Workbook();
  const bytes = await renderWorkbook(JSON.stringify(tableWorkbook(memory)));
  await book.xlsx.load(
    bytes as unknown as Parameters<typeof book.xlsx.load>[0],
  );
  const summary = book.getWorksheet("Validation summary")!;
  assert.equal(summary.rowCount, 4);
  assert.equal(
    summary.getCell("E2").value,
    "7 passed · 0 failed · 2 not applicable",
  );
  assert.equal(
    summary.getCell("E3").value,
    "1 passed · 1 failed · 1 not applicable · 1 unknown · 5 not checked",
  );
  assert.equal(summary.getCell("E4").value, "Not checked (9 checks)");
  const master = book.getWorksheet("merged (master + legal)")!;
  const headers = master.getRow(2).values;
  assert.ok(Array.isArray(headers));
  assert.deepEqual(headers.slice(1), referenceHeaders);
  assert.equal(master.getCell("BA3").value, 7);
  assert.equal(master.getCell("BA4").value, null);
  assert.equal(master.getCell("BA5").value, null);
});

test("reading-level selection requires degree findings and preserves original categorical labels", async () => {
  const calls: string[] = [];
  await analyze(
    context({
      configuration: { tasks: ["readingLevel"] },
      model: async (key, prompt, input) => {
        const task = key.split(":").at(-1)!;
        calls.push(task);
        if (task === "readingLevel") {
          assert.match(prompt, /Some College \(but no degree\)/);
          assert.ok((input as any).analysis.degrees);
        }
        return analysisResponse(task, description);
      },
    }),
    [base],
  );
  assert.deepEqual(calls, ["degrees", "readingLevel"]);
});

test("exports match the Unique ID column and all 74 original reference headers, preserve source/manual fields, and retain every legal finding", async () => {
  const job = canonicalJob({
    ...base,
    variant: "V2",
    classOfService: "Career",
    classification: ["Bachelor's degree"],
    occupationalCategory: [
      { mainCategory: "Technical", subCategory: "Surveying" },
    ],
  });
  job.degreeAnalysis.professionalLicenseRequirement.licenseType = "Surveyor";
  job.degreeAnalysis.degreeRequirementStatus.isDegreeMandatory = false;
  job.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable = true;
  job.degreeAnalysis.mandatoryStatusExplanations.degreeRequirementExplanation =
    "Supplied explanation";
  job.degreeAnalysis.educationRequirements = [
    {
      type: "Bachelor's degree",
      evidenceQuote: description,
      isMandatory: false,
    },
  ];
  job.readabilityAnalysisTextTSNPM.fleschKincaidGrade = 7.125;
  job.degreeAnalysis.deepResearchResults = ["one", "two"].map((suffix) => ({
    titleCode: "00042",
    jobTitle: job.name,
    statedDegreeRequirement: "Bachelor's degree",
    degreeRequirementType: "explicit",
    typeOfOfficialDocument: "statute",
    matchTypeForJobTitle: "exact",
    typeOfDegreeRequirement: "minimum",
    mandatoryDegreeRequirementStatus: "required",
    reasoning: suffix,
    sourceUrl: `https://example.gov/${suffix}`,
    evidenceQuote: description,
    status: suffix === "one" ? "known" : "unknown",
  }));
  job.licenseComparisons = [
    licenseComparison({
      "Skills First Licence Type": "Surveyor",
      "Matching WVU Profession": "Supplied profession",
      "Manual Minimum Education Req.": "Supplied manual choice",
    }),
  ];
  const artifacts = new Map<string, { content: string; type: string }>();
  const result = await exportResults(
    context({
      configuration: { agentId: 123 },
      artifact: async (name, content, type) => {
        artifacts.set(name, { content, type });
      },
    }),
    [job],
  );
  const memory = JSON.parse(artifacts.get("skills-first.json")!.content);
  assert.equal(memory.agentId, 123);
  assert.deepEqual(memory.jobDescriptions, result);
  const validate = new Ajv({ allowUnionTypes: true }).compile(
    JSON.parse(await readFile(new URL("schemas/memory.json", source), "utf8")),
  );
  assert.equal(validate(memory), true, JSON.stringify(validate.errors));
  const csv = parse(artifacts.get("skills-first.csv")!.content) as string[][];
  assert.deepEqual(csv[1], referenceHeaders);
  assert.equal(
    csv.length,
    4,
    "One source job with two legal findings produces two master data rows",
  );
  assert.equal(csv[2][2], "00042");
  assert.equal(csv[2][24], "false");
  assert.equal(csv[2][25], "true");
  assert.equal(csv[2][31], "Supplied explanation");
  assert.equal(csv[2][51], "7.125");
  assert.equal(csv[2][59], "Supplied manual choice");
  assert.match(csv[3][73], /Needs review: two/);
  assert.equal(
    artifacts.get("skills-first.xlsx")!.type,
    WORKBOOK_SPEC_CONTENT_TYPE,
  );
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(
    Uint8Array.from(
      await renderWorkbook(artifacts.get("skills-first.xlsx")!.content),
    ).buffer,
  );
  assert.deepEqual(
    (
      book.getWorksheet("merged (master + legal)")!.getRow(2)
        .values as unknown[]
    ).slice(1),
    referenceHeaders,
  );
  assert.equal(book.getWorksheet("Master sheet old")!.getRow(2).cellCount, 66);
  for (const name of ["merged (master + legal)", "Master sheet old"]) {
    assert.equal(book.getWorksheet(name)!.getCell("Z2").value, "isDegreeDesirable");
    assert.equal(book.getWorksheet(name)!.getCell("Z3").value, true);
  }
  assert.equal(book.getWorksheet("legal research")!.rowCount, 3);
  assert.equal(book.getWorksheet("license info")!.rowCount, 2);
  assert.equal(
    book.getWorksheet("Documents")!.getCell("D2").value,
    description,
  );
  assert.equal(
    (
      book.getWorksheet("merged (master + legal)")!
        .views[0] as ExcelJS.WorksheetViewFrozen
    ).ySplit,
    2,
  );
});

test("old records project only known fields and memory imports keep repeated business codes and leading zeros", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "skills-first-format-"));
  try {
    const old = canonicalJob({
      ...base,
      analysis: {
        mandatory: {
          findings: { isDegreeMandatory: false },
          status: "known",
          evidence: [description],
        },
      },
    });
    assert.equal(
      old.degreeAnalysis.degreeRequirementStatus.isDegreeMandatory,
      false,
    );
    assert.equal(
      old.degreeAnalysis.mandatoryStatusExplanations
        .degreeRequirementExplanation,
      null,
    );
    assert.equal(old.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable, null);
    assert.equal(old.validationScore, null);
    const partialReference = canonicalJob({
      ...base,
      licenseComparisons: [
        {
          "Skills First Licence Type": "Surveyor",
          "Manual Minimum Education Req.": "User supplied",
        },
      ],
    });
    assert.equal(
      partialReference.licenseComparisons[0].manualMinimumEducationRequirement,
      "User supplied",
    );
    assert.equal(
      partialReference.licenseComparisons[0].researchMatchesWvu,
      null,
    );
    old.degreeAnalysis.mandatoryStatusExplanations.degreeRequirementExplanation =
      "Supplied legacy explanation";
    const referenceFlags = licenseComparison({
      "DR result is likely Matching to WVU ": "false",
      "DR Vs Manual Matching": "N/A",
    });
    assert.equal(referenceFlags.researchMatchesWvu, false);
    assert.equal(referenceFlags.researchMatchesManual, "N/A");
    const reprojected = canonicalJob(old);
    const extended = canonicalJob({
      ...old,
      degreeAnalysis: {
        ...old.degreeAnalysis,
        statutesResearchResults: [{ note: "Supplied legacy statute context" }],
      },
      readabilityAnalysisTextTSNPM: { fleschKincaidGrade: 8, wordCount: 12 },
    });
    assert.deepEqual(extended.degreeAnalysis.statutesResearchResults, [
      { note: "Supplied legacy statute context" },
    ]);
    assert.equal(extended.readabilityAnalysisTextTSNPM.wordCount, 12);
    assert.equal(
      reprojected.degreeAnalysis.mandatoryStatusExplanations
        .degreeRequirementExplanation,
      "Supplied legacy explanation",
    );
    assert.equal(
      canonicalJob({ ...base, titleCode: undefined, "Class Code": "0042" })
        .titleCode,
      "0042",
    );
    const file = path.join(directory, "memory.json");
    await writeFile(
      file,
      JSON.stringify({
        agentId: 42,
        jobDescriptions: [
          {
            titleCode: "00042",
            name: "First",
            text: description,
            degreeAnalysis: old.degreeAnalysis,
          },
          {
            titleCode: "00042",
            variant: "2",
            name: "Second",
            text: description,
          },
        ],
      }),
    );
    const inputs = await parseInput(file, "memory.json", "asset");
    assert.deepEqual(
      inputs.map((row) => row.id),
      ["asset:1", "asset:2"],
    );
    const jobs = await normalize(context(), inputs);
    const memory = skillsFirstMemory(jobs);
    assert.equal(memory.agentId, 42);
    assert.equal(memory.jobDescriptions[0].titleCode, "00042");
    assert.equal(
      memory.jobDescriptions[0].degreeAnalysis.degreeRequirementStatus
        .isDegreeMandatory,
      false,
    );
    assert.equal(
      memory.jobDescriptions[1].degreeAnalysis.degreeRequirementStatus
        .isDegreeMandatory,
      null,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("license comparisons retain supplied decisions and cannot manufacture matches or evidence", () => {
  const job = canonicalJob(base);
  job.degreeAnalysis.deepResearchResults = [
    {
      sourceUrl: "https://example.gov/rule",
      evidenceQuote: description,
      status: "known",
    },
  ];
  const references = [
    licenseComparison({
      licenseType: "Surveyor",
      wvuEducationRequirement: "Supplied WVU value",
      manualMinimumEducationRequirement: "Keep this manual decision",
    }),
  ];
  const comparison = {
    referenceIndex: 0,
    researchEducationRequirement: "Research result",
    researchComparisonExplanation: "Compare supplied values",
    researchMatchesWvu: false,
    researchMatchesManual: false,
    requiresManualReview: true,
    recommendedAction: "Review",
    sourceUrl: "https://example.gov/rule",
    evidenceQuote: description,
    manualMinimumEducationRequirement: "Invented override",
  };
  assert.equal(
    reviewedLicenseComparisons(job, references, [comparison])[0]
      .manualMinimumEducationRequirement,
    "Keep this manual decision",
  );
  assert.throws(
    () =>
      reviewedLicenseComparisons(job, references, [
        { ...comparison, evidenceQuote: "Invented" },
      ]),
    /not supported/,
  );
  assert.throws(
    () =>
      reviewedLicenseComparisons(job, [licenseComparison({})], [comparison]),
    /without reference data/,
  );
  job.degreeAnalysis.deepResearchResults[0].status = "unknown";
  const uncertain = reviewedLicenseComparisons(job, references, [
    comparison,
  ])[0];
  assert.equal(uncertain.researchMatchesWvu, null);
  assert.equal(uncertain.requiresManualReview, true);
});

test("Excel exports preserve long Unicode text, literal formulas and reject executable or oversized layouts", async () => {
  const text =
    "x".repeat(29_999) + "🧪" + "Long job description\n".repeat(4000);
  const job = canonicalJob({
    ...base,
    name: '=HYPERLINK("https://example.invalid")',
    originalText: text,
  });
  const spec = tableWorkbook(skillsFirstMemory([job]));
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(
    Uint8Array.from(await renderWorkbook(JSON.stringify(spec))).buffer,
  );
  assert.equal(
    book.getWorksheet("Documents")!.getCell("C2").type,
    ExcelJS.ValueType.String,
  );
  const overflow = book.getWorksheet("Long cell text")!;
  const pieces: string[] = [];
  overflow.eachRow((row, index) => {
    if (
      index > 1 &&
      row.getCell(1).value === "Documents" &&
      row.getCell(2).value === 2 &&
      row.getCell(3).value === 4
    )
      pieces.push(String(row.getCell(5).value));
  });
  assert.equal(pieces.join(""), text);
  const invalid = (rows: unknown, widths: number[] = [20]) =>
    JSON.stringify({
      version: 1,
      sheets: [{ name: "Test", rows, widths, headerRows: 1 }],
    });
  await assert.rejects(
    renderWorkbook(invalid([[{ formula: "1+1" }]])),
    /Invalid workbook/,
  );
  await assert.rejects(
    renderWorkbook(
      invalid(
        Array.from({ length: 5000 }, () => []),
        Array(128).fill(20),
      ),
    ),
    /500,000 cells/,
  );
  await assert.rejects(
    renderWorkbook(
      JSON.stringify({ ...spec, sheets: [spec.sheets[0], spec.sheets[0]] }),
    ),
    /duplicate/,
  );
});
