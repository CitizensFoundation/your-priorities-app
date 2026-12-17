import assert from "node:assert/strict";
import test from "node:test";
import {
  skillsFirstPackage,
  resolveFrozenPackageView,
  resolvePackageView,
} from "../packages.js";
import { projectRecords, packageViewSchema } from "../recordProjection.js";
import { reviewedResearchFixture } from "./researchFixture.js";
import { packageManifest } from "../runner/packageContract.js";
import { nodeSchema } from "../schemas.js";

const manifest = packageManifest((await skillsFirstPackage()).files);
test("Skills First preserves each input row and each source finding", () => {
  const legal = {
    sourceUrl: "https://example.org/law",
    evidenceQuote: "Section A",
  };
  const job = {
    uniqueId: "ID | 180 | Manager",
    titleCode: "180",
    analysis: { research: {} },
    degreeAnalysis: {
      deepResearchResults: [legal, { ...legal, evidenceQuote: "Section B" }],
      professionalLicenseRequirement: {
        isLicenseRequired: true,
        licenseType: "Driver’s License",
      },
    },
  };
  const result = [
    ...projectRecords(manifest.view!, [
      { ...job, id: "a" },
      { ...job, id: "b" },
      { id: "c", titleCode: "180" },
    ]),
  ];
  assert.deepEqual(
    result.filter((r) => r.recordType === "job").map((r) => r.identity),
    ["b:" + job.uniqueId, "b:" + job.uniqueId, "s:c"],
  );
  assert.equal(
    new Set(
      result.filter((r) => r.recordType === "finding").map((r) => r.recordId),
    ).size,
    4,
  );
  assert.equal(result[0].data.degreeRequired, null);
  assert.equal(result[0].data.licenseRequired, true);
  assert.equal(result[0].data.occupationalLicense, false);
  assert.equal(result[0].data.hasFindings, true);
  assert.equal(result.at(-1)?.data.hasFindings, null);
  job.degreeAnalysis.professionalLicenseRequirement.licenseType =
    "Commercial Driver's License";
  assert.equal(
    [...projectRecords(manifest.view!, [{ ...job, id: "x" }])][0].data
      .occupationalLicense,
    true,
  );
  assert.throws(
    () => [...projectRecords(manifest.view!, [{ id: "x" }, { id: "x" }])],
    /distinct/,
  );
});

test("a legacy non-contract view is unavailable without weakening package validation", async () => {
  const seed = await skillsFirstPackage();
  const legacy = JSON.stringify({
    ...manifest,
    version: "1.4.1",
    view: "table",
  });
  assert.equal(await resolveFrozenPackageView(manifest.id, legacy), undefined);
  assert.equal(await resolveFrozenPackageView(manifest.id, "{"), undefined);
  assert.throws(() =>
    packageManifest({ ...seed.files, "manifest.json": legacy }),
  );
});

test("view stages accept graph identifiers without widening field keys", () => {
  const view = manifest.view!;
  const node = (id: string) => ({
    id,
    kind: "agent",
    label: "Review",
    enabled: true,
    models: {},
    configuration: {},
    position: { x: 0, y: 0 },
  });
  for (const id of [
    "1.review",
    "9",
    "x".repeat(128),
    "_bad",
    "a/b",
    "x".repeat(129),
  ]) {
    assert.equal(
      packageViewSchema.safeParse({ ...view, stages: [id] }).success,
      nodeSchema.safeParse(node(id)).success,
      id,
    );
  }
  assert.throws(() =>
    packageViewSchema.parse({
      ...view,
      fields: [...view.fields, { key: "1.review", path: "id", label: "ID" }],
    }),
  );
});

test("array projections use fallback only for empty or missing answers", () => {
  const view = packageViewSchema.parse({
    ...manifest.view!,
    component: "survey",
    fields: [
      {
        key: "answer",
        label: "Answer",
        path: "responses.approved",
        fallbackPath: "fallback",
      },
    ],
    filters: [],
    sorts: ["answer"],
    children: [],
  });
  const rows = [[false], [0], [null, "", false, 0], [null, ""], []].map(
    (answers, i) => ({
      id: String(i),
      fallback: "missing",
      responses: answers.map((approved) => ({ approved })),
    }),
  );
  assert.deepEqual(
    [...projectRecords(view, rows)].map((row) => row.data.answer),
    ["false", "0", "false\r\n|\r\n0", "missing", "missing"],
  );
});

test("fallback identities cannot collide with literal business keys", () => {
  const records = [
    ...projectRecords(manifest.view!, [
      { id: "42", citations: [{ quote: "first" }] },
      { id: "other", uniqueId: "42", citations: [{ quote: "second" }] },
      { id: "tag", uniqueId: "s:42" },
    ]),
  ];
  const jobs = records.filter((r) => r.recordType === "job");
  assert.equal(new Set(jobs.map((r) => r.identity)).size, 3);
  for (const row of records.filter((r) => r.parentRecordId)) {
    assert.equal(
      row.identity,
      jobs.find((j) => j.recordId === row.parentRecordId)!.identity,
    );
  }
});

test("in-progress stages prefer current errors and rank only explicit mandatory qualifications", () => {
  const degreeAnalysis = {
    maximumDegreeRequirement: "Master's degree",
    educationRequirements: [
      {
        type: "Master's degree",
        isMandatory: false,
        requirementStatus: "preferred",
      },
      { type: "Bachelor's degree", requirementStatus: "mandatory" },
      { type: "Associate's degree", isMandatory: true },
    ],
  };
  const [current, legacy, absent] = [
    ...projectRecords(manifest.view!, [
      {
        id: "1",
        error: "stale",
        errors: ["rewrite failed", "missing evidence"],
        degreeAnalysis,
      },
      {
        id: "2",
        error: "legacy",
        errors: [],
        degreeAnalysis: {
          educationRequirements: [
            { type: "Master's degree", isMandatory: true },
          ],
        },
      },
      {
        id: "3",
        degreeAnalysis: { maximumDegreeRequirement: "Doctoral degree" },
      },
    ]),
  ];
  assert.equal(current.data.error, "rewrite failed\r\n|\r\nmissing evidence");
  assert.equal(legacy.data.error, "legacy");
  assert.equal(absent.data.error, null);
  assert.equal(current.data.mandatoryDegreeLevel, "Bachelor's degree");
  assert.equal(current.data.maximumDegreeRequirement, "Master's degree");
  assert.equal(legacy.data.mandatoryDegreeLevel, "Master's degree");
  assert.equal(absent.data.mandatoryDegreeLevel, null);
});

test("unknown degree extraction preserves the passage but cannot establish a mandatory level", () => {
  const [job] = projectRecords(manifest.view!, [
    {
      id: "unassessed",
      analysis: {
        degrees: { status: "unknown" },
        mandatory: { status: "known" },
      },
      degreeAnalysis: {
        degreeRequirementStatus: { isDegreeAbsolutelyRequired: true },
        educationRequirements: [
          {
            type: "Bachelor's degree",
            isMandatory: true,
            evidenceQuote: "Original qualification",
          },
        ],
      },
    },
  ]);
  assert.equal(job.data.mandatoryDegreeLevel, null);
  assert.equal(job.data.isDegreeAbsolutelyRequired, true);
  assert.equal(job.data.degreeExtractionStatus, "unknown");
  assert.match(
    String(job.data.educationRequirements),
    /Original qualification/,
  );
});

test("other packages can describe a different view and historical compatibility is explicit", async () => {
  const view = packageViewSchema.parse({
    component: "surveys",
    version: 1,
    label: "Answers",
    stages: ["survey"],
    recordType: "answer",
    identity: "id",
    fields: [{ key: "rating", label: "Rating", path: "score" }],
    filters: ["rating"],
    sorts: ["rating"],
    children: [],
  });
  assert.equal(
    [...projectRecords(view, [{ id: "1", score: 0 }])][0].data.rating,
    0,
  );
  assert.equal(
    (
      await resolvePackageView("skills-first", {
        ...manifest,
        view: undefined,
        version: "1.4.1",
      })
    )?.label,
    "Job Requirements",
  );
  assert.equal(
    await resolvePackageView("skills-first", {
      ...manifest,
      view: undefined,
      version: "0.1",
    }),
    undefined,
  );
  assert.throws(() =>
    packageViewSchema.parse({ ...view, filters: ["privateField"] }),
  );
});

test("numeric business IDs group repeated values without conflating strings or source IDs", () => {
  const view = {
    ...manifest.view!,
    component: "survey",
    identity: "householdId",
  };
  const records = [
    ...projectRecords(view, [
      { id: "a", householdId: 42 },
      { id: "b", householdId: 42 },
      { id: "c", householdId: "42" },
      { id: "42" },
      { id: "d", householdId: 0 },
      { id: "e", householdId: 0 },
    ]),
  ];
  assert.equal(records[0].identity, records[1].identity);
  assert.equal(records[4].identity, records[5].identity);
  assert.equal(new Set(records.map((r) => r.identity)).size, 4);
});

test("unknown license assessments preserve raw answers only for inspection", () => {
  for (const answer of [true, false]) {
    for (const status of ["known", "unknown", null]) {
      const row = {
        id: "license",
        status: "known",
        analysis: status ? { licenses: { status } } : {},
        degreeAnalysis: {
          professionalLicenseRequirement: {
            isLicenseRequired: answer,
            licenseType: "Nursing",
          },
        },
      };
      const [{ data }] = projectRecords(manifest.view!, [row]);
      assert.equal(data.licenseStatus, status);
      assert.equal(
        data.unverifiedLicenseDecision,
        status === "unknown" ? answer : null,
      );
      for (const key of [
        "isLicenseRequired",
        "licenseRequired",
        "occupationalLicense",
      ])
        assert.equal(data[key], status === "unknown" ? null : answer, key);
    }
  }
});

test("imported proposals remain separate from both current and unresolved mandatory decisions", () => {
  const [pending, reviewed] = projectRecords(
    manifest.view!,
    ["unknown", "known"].map((status) => ({
      id: status,
      analysis: {
        mandatory: { status },
        importedMandatoryProposal: {
          isDegreeMandatory: true,
          isDegreeAbsolutelyRequired: false,
        },
      },
      degreeAnalysis: {
        degreeRequirementStatus: {
          isDegreeAbsolutelyRequired: status === "known" ? true : null,
        },
      },
    })),
  );
  for (const { data } of [pending, reviewed]) {
    assert.equal(data.importedMandatoryProposal, true);
    assert.equal(data.importedAbsoluteDegreeProposal, false);
  }
  assert.equal(pending.data.isDegreeAbsolutelyRequired, null);
  assert.equal(reviewed.data.isDegreeAbsolutelyRequired, true);
});

test("only the mandatory task can confirm a positive or negative degree answer", () => {
  for (const answer of [true, false]) {
    const row = {
      id: "one",
      status: "known",
      degreeAnalysis: {
        degreeRequirementStatus: { isDegreeAbsolutelyRequired: answer },
      },
    };
    for (const status of ["known", "unknown", null]) {
      const analysis = status
        ? {
            mandatory: {
              status,
              evidence: status === "known" ? ["Qualifications"] : [],
            },
          }
        : {};
      const [result] = projectRecords(manifest.view!, [{ ...row, analysis }]);
      assert.equal(result.data.mandatoryStatus, status);
      assert.equal(
        result.data.isDegreeAbsolutelyRequired,
        status === "known" ? answer : null,
      );
      assert.equal(
        result.data.degreeRequired,
        status === "known" ? answer : null,
      );
      assert.equal(
        result.data.unverifiedDegreeDecision,
        status === "known" ? null : answer,
      );
    }
  }
});

test("a conflicting historical review disqualifies every copy of the same legal claim", () => {
  const claim = {
    status: "known",
    jobTitle: "Surveyor",
    evidenceId: "e0",
    typeOfOfficialDocument: "statute",
    typeOfDegreeRequirement: "legalRequirement",
    mandatoryDegreeRequirementStatus: "isMandatory",
    degreeRequirementType: "Explicit Bachelor's",
    sourceUrl: "https://example.gov/rule",
    evidenceQuote: "A degree is required.",
  };
  const copy = { ...claim, evidenceId: "e17" };
  const approved = reviewedResearchFixture([claim]);
  const stage = approved.analysis.research.education;
  const other = reviewedResearchFixture([copy]).analysis.research.education;
  const project = (research: object) =>
    [
      ...projectRecords(manifest.view!, [
        {
          id: "legacy-1.4.1",
          citations: approved.citations,
          analysis: { research },
          degreeAnalysis: { deepResearchResults: [claim, copy] },
        },
      ]),
    ]
      .filter((row) => row.recordType === "finding")
      .map((row) => row.data.status);
  assert.deepEqual(project({ education: stage, licenses: other }), [
    "known",
    "known",
  ]);
  for (const disputed of [
    { ...other, status: "unknown" },
    { ...other, review: { ...other.review, supported: false } },
    {
      ...other,
      educationRequirementResearchResults: [{ ...copy, status: "unknown" }],
    },
  ]) {
    assert.deepEqual(project({ education: stage, licenses: disputed }), [
      "unknown",
      "unknown",
    ]);
    assert.deepEqual(project({ licenses: disputed, education: stage }), [
      "unknown",
      "unknown",
    ]);
  }
  // An unrelated dispute at the same URL must not invalidate this passage.
  for (const different of [
    { evidenceQuote: "A degree is preferred." },
    { jobTitle: "Inspector" },
  ]) {
    const unrelated = {
      ...other,
      status: "unknown",
      educationRequirementResearchResults: [{ ...copy, ...different }],
    };
    assert.deepEqual(project({ education: stage, licenses: unrelated }), [
      "known",
      "known",
    ]);
  }
});

test("only the exact independently reviewed claim on this source row is known", () => {
  const row = {
    jobTitle: "Analyst",
    status: "known",
    sourceUrl: "https://example.gov/rule",
    evidenceQuote: " A qualification | is required. ",
    mandatoryDegreeRequirementStatus: "isMandatory",
    typeOfDegreeRequirement: "legalRequirement",
    degreeRequirementType: "Explicit Bachelor's",
  };
  const proof = reviewedResearchFixture([row]);
  const project = (record: object, claim = row) =>
    [
      ...projectRecords(manifest.view!, [
        {
          id: "test",
          ...record,
          degreeAnalysis: { deepResearchResults: [claim] },
        },
      ]),
    ][1].data;
  assert.equal(project(proof).status, "known");
  assert.equal(project({}).status, "unknown");
  assert.equal(project({}).evidenceQuote, row.evidenceQuote);
  assert.equal(
    project(proof, { ...row, degreeRequirementType: "Explicit Associate's" })
      .status,
    "unknown",
  );
  assert.equal(project(proof, { ...row, status: "unknown" }).status, "unknown");
  for (const change of [
    (p: typeof proof) => {
      p.citations = [];
    },
    (p: typeof proof) => {
      p.analysis.research.education.citations = [];
    },
    (p: typeof proof) => {
      Reflect.deleteProperty(p.analysis.research.education.sources[0], "sourceRequestId");
    },
    (p: typeof proof) => {
      p.analysis.research.education.sources[0].extraction.requirements[0].quotes =
        [row.evidenceQuote.trim()];
    },
    (p: typeof proof) => {
      p.analysis.research.education.review.supported = false;
    },
    (p: typeof proof) => {
      p.analysis.research.education.review.issues.push(
        "Jurisdiction not confirmed",
      );
    },
    (p: typeof proof) => {
      p.analysis.research.education.status = "unknown";
    },
  ]) {
    const altered = structuredClone(proof);
    change(altered);
    assert.equal(project(altered).status, "unknown");
  }
});
