import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadAgent } from "./skillsFirstFixture.js";
import { analysisResponse } from "./analysisFixture.js";
import { preparePartnerData } from "./manual/idahoPartner.js";
import { idahoInputReport } from "./manual/idahoInputReport.js";
import { idahoHeaders } from "./manual/idahoData.js";
import { writePartnerBundle } from "./manual/idahoPartnerReport.js";
import type { Context } from "../runner/run.js";

const source =
  "Qualifications:\r\nSome positions require a Driver’s license.\nExperience: planning programs; giving public presentations.\nRésumé preparation";
const job = {
  id: "one",
  name: "Program manager",
  source: "upload",
  text: source,
  status: "complete",
  jurisdiction: "Idaho, USA",
  analysis: {},
  citations: [],
  errors: [],
};
const context = (model: Context["model"], tasks?: string[]): Context => ({
  nodeId: "analyze",
  mode: "trial",
  configuration: tasks ? { tasks } : {},
  model,
  connector: async () => {
    throw new Error("Unexpected connector");
  },
  progress: async () => {},
  checkpoint: async () => {},
  restore: async () => undefined,
  artifact: async () => {},
  cancelled: async () => false,
});
const helpers = () =>
  import(
    new URL(
      "../../../workflow-packages/skills-first/source/documentEvidence.ts",
      import.meta.url,
    ).href
  );

test("document passage IDs preserve Unicode, unpunctuated lines and source bytes; unknown IDs and edited quotations fail", async () => {
  const { documentPassages, resolveDocumentEvidence } = await helpers();
  const passages = documentPassages(source);
  assert.ok(passages.some((p: any) => p.text === "Qualifications:"));
  assert.ok(passages.some((p: any) => p.text === "Résumé preparation"));
  assert.ok(passages.every((p: any) => source.includes(p.text)));
  const license = passages.find((p: any) => p.text.includes("Driver’s"))!;
  const response = {
    status: "known",
    evidenceIds: [license.id],
    findings: {
      barriersToNonDegreeApplicants: "Conditional license",
      barriers: [{ evidenceId: license.id, explanation: "Conditional" }],
    },
  };
  const result = resolveDocumentEvidence(response, source, "barriers");
  assert.deepEqual(result.evidence, [license.text]);
  assert.equal(result.findings.barriers[0].wording, license.text);
  assert.equal(response.findings.barriers[0].evidenceId, license.id);
  assert.throws(
    () =>
      resolveDocumentEvidence(
        { ...response, evidenceIds: ["invented"] },
        source,
        "barriers",
      ),
    /Unknown document/,
  );
  assert.throws(
    () =>
      resolveDocumentEvidence(
        { ...response, evidence: ["A drivers license is required."] },
        source,
        "barriers",
      ),
    /conflicts/,
  );
  assert.throws(
    () =>
      resolveDocumentEvidence(
        { ...response, evidenceIds: [license.id, license.id] },
        source,
        "barriers",
      ),
    /Invalid document/,
  );
  assert.throws(
    () =>
      resolveDocumentEvidence(
        {
          status: "unknown",
          evidenceIds: [],
          findings: {
            validationChecks: { degreeMandatoryConsistency: "unknown" },
          },
        },
        source,
        "consistency",
      ),
    /pass, fail or n\/a/,
  );
});

test("all analysis tasks bind nested quotations, preserve unknown decisions and export separate description findings", async () => {
  const analyze = await loadAgent("analysis");
  const output = (await analyze(
    context(async (key, system, input) => {
      const task = key.split(":").at(-1)!;
      const current = input as any;
      const license = current.sourcePassages.find((p: any) =>
        p.text.includes("Driver’s"),
      );
      const raw = analysisResponse(task, source, true) as any;
      delete raw.evidence;
      raw.evidenceIds = task === "degrees" ? [] : [license.id];
      if (task === "degrees" || task === "licenses") {
        raw.findings.documentStatement =
          task === "degrees" ? "not_stated" : "conditional";
        raw.findings.documentStatementExplanation =
          task === "degrees"
            ? "The supplied qualifications describe experience without stating an education requirement."
            : "The license applies to some positions.";
      }
      if (task === "mandatory") {
        delete raw.findings.degreePreferenceQuote;
        raw.findings.degreePreferenceEvidenceId = null;
      }
      if (task === "licenses") {
        raw.findings.isLicenseRequired = true;
        raw.findings.licenseType = "Drivers License";
        raw.findings.licenseDescription = license.text;
      }
      if (task === "consistency")
        for (const k of Object.keys(raw.findings.validationChecks))
          raw.findings.validationChecks[k] = "pass";
      if (task === "readingLevel") {
        assert.ok(system.includes("straight apostrophes"));
        delete raw.findings.difficultPassages;
        raw.findings.difficultPassageIds = [license.id];
        raw.findings.readabilityLevel = "Bachelor’s Degree";
      }
      return raw;
    }),
    [job],
  )) as any[];
  const row = output[0];
  assert.deepEqual(row.errors, []);
  assert.equal(
    row.analysis.documentRequirements.degree.statement,
    "not_stated",
  );
  assert.equal(
    row.analysis.documentRequirements.license.statement,
    "conditional",
  );
  assert.equal(
    row.degreeAnalysis.degreeRequirementStatus.isDegreeAbsolutelyRequired,
    null,
  );
  assert.equal(
    row.degreeAnalysis.professionalLicenseRequirement.isLicenseRequired,
    null,
  );
  assert.equal(
    row.degreeAnalysis.professionalLicenseRequirement.licenseType,
    "Driver's license",
  );
  assert.ok(
    row.degreeAnalysis.professionalLicenseRequirement.licenseDescription.includes(
      "Driver’s",
    ),
  );
  assert.equal(
    row.readingLevelGradeAnalysis.readabilityLevel,
    "Bachelor's Degree",
  );
  assert.ok(
    row.readingLevelGradeAnalysis.difficultPassages[0].includes("Driver’s"),
  );
  assert.equal(row.validationScore, 9);
  const exported: { name: string; data: string }[] = [];
  const exporter = await loadAgent("export");
  await exporter(
    {
      ...context(async () => {
        throw new Error("No model call for export");
      }),
      nodeId: "export",
      artifact: async (name, data) => {
        exported.push({ name, data });
      },
    },
    output,
  );
  const spec = JSON.parse(exported.find((a) => a.name.endsWith(".xlsx"))!.data);
  const documents = spec.sheets.find((s: any) => s.name === "Documents");
  assert.equal(documents.rows[1][9], "not_stated");
  assert.equal(documents.rows[1][11], "conditional");
  assert.match(documents.rows[1][13], /Supplied description only/);
  const master = spec.sheets.find((s: any) => s.name === "Master sheet old");
  const licenseColumn = master.rows[1].indexOf("isLicenseRequired");
  assert.ok(licenseColumn >= 0);
  assert.equal(master.rows[2][licenseColumn], null);
});

test("at-hire license decisions distinguish supported yes and no from unresolved scope", async () => {
  const analyze = await loadAgent("analysis");
  for (const [statement, description, answer, expected] of [
    ["required", "Every applicant must already hold a license at hire.", true, true],
    ["explicitly_not_required", "Applicants can be hired without a license.", false, false],
    ["conditional", "Only certain unspecified assignments require a license.", false, null],
    ["unclear", "Licensing details will be supplied separately.", true, null],
    ["not_stated", "Experience in public speaking is required.", false, null],
    ["not_stated", "Experience in public speaking is required.", true, null],
  ] as const) {
    const licenseResponse = {
      status: "known",
      evidenceIds: statement === "not_stated" ? [] : ["p0"],
      findings: {
        isLicenseRequired: answer,
        includesDegreeRequirement: null,
        licenseType: null,
        licenseDescription: null,
        issuingAuthority: null,
        documentStatement: statement,
        documentStatementExplanation: description,
      },
    };
    const [row] = (await analyze(
      context(async () => licenseResponse, ["licenses"]),
      [{ ...job, text: description }],
    )) as any[];
    assert.deepEqual(row.errors, []);
    assert.equal(row.analysis.licenses.licenseDecisionScope, "at_hire_for_this_job");
    assert.equal(row.analysis.licenses.findings.isLicenseRequired, expected, statement);
    assert.equal(
      row.degreeAnalysis.professionalLicenseRequirement.isLicenseRequired,
      expected,
      statement,
    );
    assert.equal(row.analysis.documentRequirements.license.statement, statement);
  }
});

test("degree codes agree with the prompt and explicit no-degree evidence stays verbatim", async () => {
  const analyze = await loadAgent("analysis");
  const text = "No college degree is required.";
  const [row] = (await analyze(
    context(async (_key, _system, input) => {
      for (const [name, category] of Object.entries((input as any).educationTypes))
        assert.equal((category as any).code, name);
      return {
        status: "known",
        evidenceIds: ["p0"],
        findings: {
          needsCollegeDegree: false,
          maximumDegreeRequirement: "None",
          includesMultipleJobLevelsWithDifferentEducationalRequirements: false,
          documentStatement: "explicitly_not_required",
          documentStatementExplanation: "The posting explicitly waives a degree.",
          educationRequirements: [{
            type: "None",
            isMandatory: true,
            requirementStatus: "mandatory",
            evidenceId: "p0",
          }],
        },
      };
    }, ["degrees"]),
    [{ ...job, text }],
  )) as any[];
  assert.deepEqual(row.errors, []);
  assert.equal(row.degreeAnalysis.maximumDegreeRequirement, "none");
  assert.deepEqual(row.degreeAnalysis.educationRequirements, []);
  assert.deepEqual(row.classification, []);
  assert.deepEqual(row.analysis.degrees.findings.educationRequirements, []);
  assert.deepEqual(row.analysis.degrees.evidence, [text]);
  assert.deepEqual(row.analysis.documentRequirements.degree.evidence, [text]);
  assert.equal(row.degreeAnalysis.degreeRequirementStatus.isDegreeAbsolutelyRequired, null);
});

test("no-degree entries cannot hide another qualification or a missing citation", async () => {
  const { resolveDocumentEvidence } = await helpers();
  const text = "No college degree is required. A diploma is preferred.";
  const exemption = { type: "none", isMandatory: true, requirementStatus: "mandatory", evidenceId: "p0" };
  const resolve = (educationRequirements: object[], evidenceIds = ["p0"]) =>
    resolveDocumentEvidence({
      status: "known", evidenceIds,
      findings: {
        needsCollegeDegree: false,
        maximumDegreeRequirement: "none",
        documentStatement: "explicitly_not_required",
        documentStatementExplanation: "Degree waived",
        educationRequirements,
      },
    }, text, "degrees");
  assert.deepEqual(resolve([exemption]).findings.educationRequirements, []);
  assert.throws(() => resolve([exemption, { type: "High school", evidenceId: "p1" }]), /exemption/);
  assert.throws(() => resolve([exemption], ["p1"]), /exemption/);
  assert.throws(() => resolve([{ ...exemption, evidenceId: "invented" }]), /Unknown document/);
});

test("a no-degree maximum requires an evidenced exemption and no real qualifications", async () => {
  const { resolveDocumentEvidence } = await helpers();
  const text = "No degree required.";
  const requirement = {
    type: "Bachelor's degree", isMandatory: true, requirementStatus: "mandatory", evidenceId: "p0",
  };
  for (const maximumDegreeRequirement of ["None", "none"]) {
    const resolve = (changes: object, evidence: object = { evidenceIds: ["p0"] }) =>
      resolveDocumentEvidence({
        status: "known", ...evidence,
        findings: {
          maximumDegreeRequirement,
          needsCollegeDegree: false,
          educationRequirements: [],
          documentStatement: "explicitly_not_required",
          documentStatementExplanation: "The posting explicitly waives a degree.",
          ...changes,
        },
      }, text, "degrees");
    assert.equal(resolve({}).findings.maximumDegreeRequirement, "none");
    assert.equal(resolve({}, { evidence: [text] }).findings.maximumDegreeRequirement, "none");
    for (const changes of [
      { needsCollegeDegree: true, educationRequirements: [requirement] },
      { needsCollegeDegree: true },
      { educationRequirements: [requirement] },
      {
        documentStatement: "preferred",
        educationRequirements: [{ ...requirement, isMandatory: false, requirementStatus: "preferred" }],
      },
      { documentStatement: "not_stated" },
      { documentStatement: "unclear" },
    ]) assert.throws(() => resolve(changes), /unsupported no-degree exemption/);
    for (const evidence of [{ evidenceIds: [] }, { evidence: ["Invented"] }])
      assert.throws(() => resolve({}, evidence), /unsupported no-degree exemption/);
  }
});

test("conflicting review verdict aliases cannot become a positive assessment", async () => {
  const { resolveDocumentEvidence } = await helpers();
  for (const field of ["checks", "educationRequirements"]) {
    const review = (alias: boolean | null, evidence: object = { evidenceIds: ["p0"] }) =>
      resolveDocumentEvidence({
        status: "known", ...evidence,
        findings: {
          [field]: [{
            type: "Bachelor's degree", quotationOccursExactly: true, supportsClaim: true,
            supportsClaimedRequirementOrPreference: alias,
          }],
        },
      }, source, "evidence");
    assert.equal(review(true).status, "known");
    assert.throws(() => review(false), /Conflicting education evidence verdicts/);
    assert.throws(() => review(null), /Conflicting education evidence verdicts/);
    assert.throws(() => review(false, { evidence: ["Qualifications:"] }), /Conflicting/);
  }
});

test("duplicate education review collections are rejected before any verdict is accepted", async () => {
  const { resolveDocumentEvidence } = await helpers();
  const findings = {
    checks: [{ claim: "Degree", quotationOccursExactly: true, supportsClaim: true }],
    educationRequirements: [{
      type: "Bachelor's degree", quotationOccursExactly: false,
      supportsClaim: false, evidenceId: "invented",
    }],
  };
  for (const evidence of [{ evidenceIds: ["p0"] }, { evidence: ["Qualifications:"] }])
    assert.throws(
      () => resolveDocumentEvidence({ status: "known", findings, ...evidence }, source, "evidence"),
      /Ambiguous education evidence/,
    );
});

test("education review verdicts use selected passages without re-extracting qualifications", async () => {
  const analyze = await loadAgent("analysis");
  const text = "A bachelor's degree in accounting is required.";
  const type = "Bachelor's degree";
  for (const supportField of ["supportsClaimedRequirementOrPreference", "supportsClaim"]) {
    const [row] = (await analyze(
      context(async (key) => {
        const findings: Record<string, YpWorkflowJson> = key.endsWith(":degrees") ? {
          needsCollegeDegree: true,
          maximumDegreeRequirement: type,
          includesMultipleJobLevelsWithDifferentEducationalRequirements: false,
          documentStatement: "required",
          documentStatementExplanation: "Accounting degree required",
          educationRequirements: [{
            type, isMandatory: true, requirementStatus: "mandatory", evidenceId: "p0",
          }],
        } : {
          educationRequirements: [{
            type, quotationOccursExactly: true, [supportField]: true,
          }],
        };
        return { status: "known", evidenceIds: ["p0"], findings };
      }, ["evidence"]),
      [{ ...job, text }],
    )) as any[];
    assert.deepEqual(row.errors, []);
    assert.deepEqual(row.analysis.evidence.findings.checks, [{
      claim: type, quotationOccursExactly: true, supportsClaim: true,
    }]);
    assert.deepEqual(row.analysis.evidence.evidence, [text]);
    assert.equal(row.degreeAnalysis.educationRequirements[0].isMandatory, true);
    assert.equal(row.degreeAnalysis.educationRequirements[0].evidenceQuote, text);
  }
});

test("education reviews cannot invent passages, bypass checks or promote uncertainty", async () => {
  const { resolveDocumentEvidence } = await helpers();
  const review = (check: object) => resolveDocumentEvidence({
    status: "known", evidenceIds: ["p0"], findings: { checks: [check] },
  }, source, "evidence");
  const check = { claim: "degree", quotationOccursExactly: true, supportsClaim: true };
  assert.equal(review(check).status, "known");
  const list = resolveDocumentEvidence({
    status: "known", evidenceIds: ["p0"], findings: [check, { ...check, supportsClaim: false }],
  }, source, "evidence");
  assert.deepEqual(list.findings.checks, [check, { ...check, supportsClaim: false }]);
  assert.equal(list.status, "unknown");
  assert.deepEqual(list.evidence, ["Qualifications:"]);
  assert.equal(review({ ...check, supportsClaim: null }).status, "unknown");
  assert.equal(review({ ...check, quotationOccursExactly: false }).status, "unknown");
  assert.throws(() => review({ type: "none" }), /Invalid education evidence check/);
  assert.throws(() => review({ ...check, evidenceId: "fake" }), /Unknown document/);
  assert.throws(() => review({ ...check, evidenceQuote: "Invented" }), /conflicts/);
});

test("derived education facts still need support and a verified source quotation", async () => {
  const { resolveDocumentEvidence } = await helpers();
  const text = "A bachelor's degree is preferred.";
  const direct = { claim: "Preferred degree", quotationOccursExactly: true, supportsClaim: true };
  const derived = { claim: "Single level", quotationOccursExactly: null, supportsClaim: true };
  const review = (checks: object[], status = "known", evidenceIds = ["p0"]) =>
    resolveDocumentEvidence({ status, evidenceIds, findings: { checks } }, text, "evidence");
  const supported = review([direct, derived]);
  assert.equal(supported.status, "known");
  assert.deepEqual(supported.findings.checks, [direct, derived]);
  assert.equal(review([direct, derived], "unknown").status, "unknown");
  assert.equal(review([direct, derived], "known", []).status, "unknown");
  assert.equal(review([derived]).status, "unknown");
  assert.equal(review([]).status, "unknown");
  for (const overrides of [
    { supportsClaim: null }, { supportsClaim: false }, { quotationOccursExactly: false },
    { evidenceId: "p0" }, { evidenceQuote: text }, { type: "Bachelor's degree" },
  ]) {
    assert.equal(review([direct, { ...derived, ...overrides }]).status, "unknown");
  }
});

test("nested degree/preference passage selections cannot introduce a retyped quote", async () => {
  const { documentPassages, resolveDocumentEvidence } = await helpers();
  const text =
    "A Bachelor’s degree is preferred. Experience is an alternative.";
  const id = documentPassages(text)[0].id;
  const response = {
    status: "known",
    evidenceIds: [id],
    findings: {
      documentStatement: "preferred",
      documentStatementExplanation: "A preference is stated.",
      educationRequirements: [
        {
          type: "Bachelor's degree",
          isMandatory: false,
          requirementStatus: "preferred",
          evidenceId: id,
        },
      ],
    },
  };
  assert.equal(
    resolveDocumentEvidence(response, text, "degrees").findings
      .educationRequirements[0].evidenceQuote,
    "A Bachelor’s degree is preferred.",
  );
  assert.equal(
    resolveDocumentEvidence(
      {
        status: "known",
        evidenceIds: [id],
        findings: { degreePreferenceEvidenceId: id },
      },
      text,
      "mandatory",
    ).findings.degreePreferenceQuote,
    "A Bachelor’s degree is preferred.",
  );
  response.findings.educationRequirements[0].evidenceId = "missing";
  assert.throws(
    () => resolveDocumentEvidence(response, text, "degrees"),
    /Unknown document/,
  );
});

test("partner Markdown report distinguishes the full input profile, selected rows and processing gaps and is checksummed", async () => {
  const directory = await mkdtemp("/tmp/idaho-input-report-");
  try {
    const csv = [
      idahoHeaders.join(","),
      ...Array.from({ length: 12 }, (_, i) =>
        idahoHeaders
          .map((field) =>
            field === "Class Code"
              ? "0180"
              : field === "Class Title"
                ? "Manager " + i
                : field === "Qualifications"
                  ? i === 11
                    ? ""
                    : "Experience required."
                  : field === "Summary"
                    ? "Summary"
                    : "",
          )
          .join(","),
      ),
    ].join("\n");
    const sourcePath = path.join(directory, "source.csv");
    await writeFile(sourcePath, csv);
    const data = await preparePartnerData(
      path.join(directory, "input"),
      sourcePath,
    );
    assert.equal(data.profile.records, 12);
    assert.equal(
      data.profile.fields.find((f) => f.field === "Qualifications")!.missing,
      1,
    );
    const report = idahoInputReport({
      data,
      mode: "live",
      records: [],
      filterReady: false,
    });
    assert.match(report, /Source data records: 12/);
    assert.match(report, /first 10 data rows/);
    assert.match(report, /Qualifications \| 11 \| 1/);
    assert.match(report, /1 distinct qualifications texts/);
    assert.match(report, /Numeric title suffixes/);
    assert.match(report, /not establish that an external degree/);
    assert.match(report, /processing defects, not missing Idaho inputs/);
    const flagged = idahoInputReport({
      data,
      mode: "live",
      records: [
        {
          name: "Manager",
          errors: [],
          analysis: {
            consistency: {
              findings: {
                validationChecks: {
                  alternativeQualificationsConsistency: "fail",
                },
              },
            },
          },
        },
      ],
      filterReady: false,
    });
    assert.match(flagged, /Records with failed consistency checks: 1/);
    assert.match(flagged, /records with processing errors: 0/);
    assert.match(flagged, /alternativeQualificationsConsistency/);
    await writePartnerBundle({
      output: directory,
      data,
      mode: "live",
      records: [],
      executionPassed: false,
    });
    const share = path.join(directory, "for-partners");
    assert.equal(
      await readFile(path.join(share, "IDAHO-INPUT-ANALYSIS.md"), "utf8"),
      report,
    );
    const manifest = JSON.parse(
      await readFile(path.join(share, "SHA256SUMS.json"), "utf8"),
    );
    assert.ok(manifest["IDAHO-INPUT-ANALYSIS.md"]);
    assert.ok(manifest["input-source-profile.json"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
