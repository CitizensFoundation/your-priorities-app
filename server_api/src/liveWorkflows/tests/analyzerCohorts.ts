import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Sequelize } from "sequelize";
import { reviewedResearchFixture } from "./researchFixture.js";
import { projectRecords } from "../recordProjection.js";
import { withDataset } from "../skillsFirstAnalyzer/db.js";
import { analyze } from "../skillsFirstAnalyzer/service.js";

/** Run only on the disposable group created by packageRecords.browser.manual. */
export async function checkAnalyzerCohorts(db: Sequelize, view: YpPackageView) {
  const runId = randomUUID();
  const ug = "Explicit Bachelor's";
  const grad = "Explicit Graduate/Professional";
  const finding = (
    degreeRequirementType: string | null,
    matchTypeForJobTitle = "exact",
    status = "known",
  ) => ({
    jobTitle: "Inspector",
    status,
    degreeRequirementType,
    matchTypeForJobTitle,
    typeOfOfficialDocument: "statute",
    typeOfDegreeRequirement: "legalRequirement",
    mandatoryDegreeRequirementStatus: "isMandatory",
    sourceUrl: "https://example.org/rule",
    evidenceQuote: "Qualification text",
  });
  const assessed = (findings: ReturnType<typeof finding>[]) => {
    const proof = reviewedResearchFixture(findings);
    return {
      ...proof,
      analysis: {
        ...proof.analysis,
        mandatory: { status: "known", evidence: ["Qualifications"] },
      },
    };
  };
  const job = (
    id: string,
    comparisons?: string[],
    findings: ReturnType<typeof finding>[] = [],
    licenseType = "Occupational",
  ) => ({
    id,
    name: id,
    uniqueId: id,
    ...assessed(findings),
    degreeAnalysis: {
      maximumDegreeRequirement: "Master's degree",
      degreeRequirementStatus: { isDegreeAbsolutelyRequired: !!comparisons },
      educationRequirements: comparisons && [
        { type: "Bachelor's degree", isMandatory: true },
        { type: "Master's degree", requirementStatus: "preferred" },
      ],
      professionalLicenseRequirement: {
        isLicenseRequired: !!comparisons,
        licenseType,
      },
      deepResearchResults: findings,
    },
    licenseComparisons: comparisons?.map((combinedManualAndResearch) => ({
      combinedManualAndResearch,
    })),
  });
  const hiddenBarrier = (
    id: string,
    jurisdiction: string,
    licenseType: string,
    requirement = "Higher Education Degree",
  ) => {
    const base = job(id, [requirement], [], licenseType);
    return {
      ...base,
      jurisdiction,
      degreeAnalysis: {
        ...base.degreeAnalysis,
        degreeRequirementStatus: {
          isDegreeAbsolutelyRequired: false,
          substitutionPossible: true,
        },
      },
    };
  };
  const conflicting = hiddenBarrier("band-conflict", "Idaho", "Teaching");
  const hidden = [
    hiddenBarrier("id-teaching", "Idaho, USA", "Instructional Certificate"),
    hiddenBarrier("nj-other", "NJ", "Other certification"),
    hiddenBarrier(
      "nj-teaching",
      "New Jersey, USA",
      "Instructional Certificate",
    ),
    hiddenBarrier("id-graduate", "Idaho", "Teaching", grad),
    {
      ...conflicting,
      ...assessed([finding(ug), finding(ug, "partial")]),
      degreeAnalysis: {
        ...conflicting.degreeAnalysis,
        deepResearchResults: [finding(ug), finding(ug, "partial")],
      },
      licenseComparisons: [ug, grad].map((combinedManualAndResearch) => ({
        licenseType: "Teaching",
        combinedManualAndResearch,
      })),
    },
  ];
  const fixtures = [
    {
      ...job("verified", [ug], [finding(ug), finding(ug, "partial")]),
      titleCode: "IT-LEVEL-2",
    },
    job("lower", ["High school"], [finding("Implicit Associate's")]),
    job("college", ["Some college"], [finding(ug), finding(ug, "partial")]),
    job("uncertain", ["Could Not Determine"]),
    job("unrecognized", ["New category"]),
    job("missing", [], [finding(ug, "partial")]),
    job("conflict", [ug, "High school"], [finding(ug), finding(ug, "partial")]),
    job("driver", [ug], [], "Driver’s License"),
    job("commercial", [ug], [], "Commercial Driver's License"),
    { ...job("failed", [ug]), errors: ["rewrite failed"], error: null },
    {
      ...job("failed-rewrite", undefined, [
        finding(ug),
        finding(ug, "partial"),
      ]),
      errors: ["rewrite failed"],
    },
    job("rejected", undefined, [finding(ug, "exact", "unknown")]),
    {
      ...job("imported", undefined, [finding(ug)]),
      analysis: {},
      citations: [],
    },
    job("no-quote", undefined, [{ ...finding(ug), evidenceQuote: "" }]),
    job("other-cohort", undefined, [
      { ...finding(ug), typeOfOfficialDocument: "regulation" },
    ]),
    job("employer-posting", undefined, [
      {
        ...finding(ug),
        typeOfOfficialDocument: "jobPosting",
        typeOfDegreeRequirement: "jobDescriptionRequirement",
      },
    ]),
    ...["exact", "partial"].flatMap((match) => [
      job(match + "-unknown-level", undefined, [finding(null, match)]),
      job(match + "-graduate", undefined, [finding(grad, match)]),
      job(match + "-both", undefined, [
        finding(ug, match),
        finding(grad, match),
      ]),
    ]),
    ...hidden,
    {
      ...job("unsupported-yes", ["High school"]),
      analysis: { mandatory: { status: "unknown", evidence: [] } },
      status: "known",
    },
    {
      ...hiddenBarrier("unsupported-no", "Idaho", "Teaching", grad),
      analysis: { mandatory: { status: "unknown", evidence: [] } },
    },
  ];
  const rows = [
    ...projectRecords(view, [
      ...fixtures,
      // This sibling is in the same undergraduate band. The bachelor's
      // sibling already classifies this job so it cannot also be "other".
      {
        ...job(
          "verified-sibling",
          ["Explicit Associate's"],
          [finding(ug, "partial")],
        ),
        uniqueId: "verified",
        name: "verified",
      },
      // Only a sibling source has a finding. A failed sibling must not qualify.
      ...["commercial", "driver"].map((uniqueId) => {
        const findings = [
          { ...finding(null), typeOfOfficialDocument: "classification" },
        ];
        return {
          id: uniqueId + "-research",
          uniqueId,
          ...assessed(findings),
          degreeAnalysis: { deepResearchResults: findings },
          errors: uniqueId === "driver" ? ["failed"] : [],
        };
      }),
    ]),
  ];
  await db.transaction(async (transaction) => {
    await db.query(
      `INSERT INTO yp_live_workflow_records
      ("groupId","runId","recordType","recordId","parentRecordId",identity,data)
      SELECT 2,$1,"recordType","recordId","parentRecordId",identity,data FROM
      jsonb_to_recordset($2::jsonb) AS t("recordType" text,"recordId" text,"parentRecordId" text,identity text,data jsonb)`,
      { bind: [runId, JSON.stringify(rows)], transaction },
    );
    await withDataset(db, transaction, 2, runId, "analyze", async () => {
      interface Step {
        id: string;
        count: number;
        filters: Record<string, unknown>;
        children: Step[];
      }
      const query = async (filters: Record<string, unknown>) =>
        (await analyze("query", {
          filters,
          dedupe: true,
          columns: ["name"],
        })) as { total: number; rows: { name: string }[] };
      const steps = new Map<string, Step>();
      const tree = async (area: string) => {
        const result = (await analyze("tree", area)) as { root_steps: Step[] };
        const pending = [...result.root_steps];
        while (pending.length) {
          const step = pending.pop()!;
          steps.set(step.id, step);
          pending.push(...step.children);
        }
      };
      for (const area of [
        "job_description_analysis",
        "occupational_license_analysis",
        "legal_research_analysis",
      ])
        await tree(area);
      const expectJobs = async (id: string, expected: string[]) => {
        const step = steps.get(id)!;
        assert.equal(step.count, expected.length, id);
        const result = await query(step.filters);
        assert.deepEqual(
          result.rows.map((row) => row.name).sort(),
          expected.sort(),
          id,
        );
      };
      const eligible = fixtures.slice(0, 9).map((job) => job.name);
      await expectJobs("deg_2", eligible);
      await expectJobs("deg_2a", eligible);
      await expectJobs("deg_2b", []);
      await expectJobs("lic_3", [...eligible, ...hidden.map((j) => j.name)]);
      for (const id of ["lic_2b_i_a", "lic_2b_i_c_1", "legal_lic_ug_no_jd_deg"])
        await expectJobs(id, ["nj-teaching"]);
      for (const id of ["lic_2b_i_b", "lic_2b_i_c_2"])
        await expectJobs(id, ["id-graduate"]);
      for (const id of ["lic_2b_i_unspecified", "lic_2b_i_c_unspecified"])
        await expectJobs(id, ["id-teaching", "nj-other", "band-conflict"]);
      await expectJobs("legal_jd", eligible);
      await expectJobs("legal_jd_hasrows", [
        "verified",
        "lower",
        "college",
        "missing",
        "conflict",
        "commercial",
      ]);
      await expectJobs("legal_jd_nostat", [
        "uncertain",
        "unrecognized",
        "driver",
      ]);
      await expectJobs("legal_pa_ug_lic_bg_grad", []);
      await expectJobs("legal_pa_ug_lic_bg_other", [
        "band-conflict",
        "conflict",
        "missing",
      ]);
      const licensedPartial = steps.get("legal_pa_ug_lic")!;
      assert.equal(
        licensedPartial.children.reduce((sum, child) => sum + child.count, 0),
        licensedPartial.count,
      );
      await expectJobs("legal_lic_ug_total", [
        "commercial",
        "verified",
        "nj-teaching",
      ]);
      assert.equal(
        (
          await query({
            licenseDegreeStatus: "required",
            licenseDegreeBand: "conflicting",
          })
        ).total,
        1,
      );
      await expectJobs("lic_2a_i", ["verified", "commercial"]);
      await expectJobs("lic_2a_ii", ["lower", "college"]);
      await expectJobs("lic_2a_unresolved", [
        "uncertain",
        "unrecognized",
        "missing",
        "conflict",
      ]);
      // A source code containing "-level" is an ordinary, countable job.
      const status = (await analyze("status", null)) as {
        unique_titles: number;
        coverage: Record<string, number>;
      };
      assert.equal(status.unique_titles, fixtures.length);
      assert.equal((await query({})).total, fixtures.length);
      assert.equal((await query({ name: "failed-rewrite" })).total, 1);
      assert.equal((await query({ titleCode: "IT-LEVEL-2" })).total, 1);
      assert.equal(steps.get("legal_u")!.count, status.coverage.jobTitleLegal);
      // An employer's mandatory degree can be verified, yet still only
      // establish a posting requirement. Keep it in the broader research view.
      assert.equal(
        (
          await query({
            ...steps.get("legal_u")!.filters,
            name: "employer-posting",
            findingStatus: "known",
            mandatoryDegreeRequirementStatus: "isMandatory",
          })
        ).total,
        1,
      );
      await expectJobs("legal_u_mand", [
        "verified",
        "lower",
        "college",
        "missing",
        "conflict",
        "other-cohort",
        "exact-unknown-level",
        "exact-graduate",
        "exact-both",
        "partial-unknown-level",
        "partial-graduate",
        "partial-both",
        "band-conflict",
      ]);
      for (const id of [
        "legal_u",
        "legal_u_mand",
        "legal_ex",
        "legal_pa",
        "legal_sum_nolic",
        "legal_total_mandated",
      ]) {
        const step = steps.get(id)!;
        const drillDown = await query(step.filters);
        assert.equal(drillDown.total, step.count, id);
        assert.ok(
          !drillDown.rows.some((row) => row.name === "failed-rewrite"),
          id,
        );
      }
      await expectJobs("legal_ex_ug_lic_bg_bach", ["verified"]);
      await expectJobs("legal_pa_ug_lic_bg_bach", ["verified"]);
      await expectJobs("legal_ex_ug_lic_bg_hs_sc", ["lower", "college"]);
      await expectJobs("legal_pa_ug_lic_bg_hs_sc", ["college"]);
      await expectJobs("legal_ex_ug_lic_no_deg_prereq", ["lower"]);
      await expectJobs("legal_ex_grad", ["exact-graduate"]);
      await expectJobs("legal_pa_grad", ["partial-graduate"]);
      await expectJobs("legal_sum_nolic", [
        "other-cohort",
        "exact-both",
        "partial-both",
      ]);
      await expectJobs("legal_cross_jd_not_lic_other_legal", [
        "lower",
        "college",
      ]);
      await expectJobs("legal_total_mandated", [
        "verified",
        "lower",
        "college",
        "missing",
        "conflict",
        "commercial",
        "nj-teaching",
        "band-conflict",
        "other-cohort",
        "exact-both",
        "partial-both",
      ]);
      await expectJobs("legal_gap_329_minus_229", [
        "band-conflict",
        "nj-teaching",
        "other-cohort",
        "exact-both",
        "partial-both",
      ]);
      assert.deepEqual(
        (await query({ findingStatus: "unknown" })).rows
          .map((r) => r.name)
          .sort(),
        ["imported", "no-quote", "rejected"],
      );
      assert.equal(
        (await query({ findingStatus: "known", name: "imported" })).total,
        0,
      );
      for (const [name, value] of [
        ["unsupported-yes", "TRUE"],
        ["unsupported-no", "FALSE"],
      ]) {
        assert.equal(
          (
            await query({
              name,
              mandatoryStatus: "unknown",
              unverifiedDegreeDecision: value,
              isDegreeAbsolutelyRequired: { is_null: true },
            })
          ).total,
          1,
        );
        assert.equal(
          (await query({ name, isDegreeAbsolutelyRequired: value })).total,
          0,
        );
      }
      assert.equal(status.coverage.resolvedHiddenComparison, hidden.length);
      assert.equal(status.coverage.resolvedMandatoryComparison, 4);
      // Picker operations explicitly handle blanks. Cohort operators retain SQL null semantics.
      const blankErrors = (await query({ error: { is_null: true } })).total;
      assert.equal(
        (await query({ error: { include_values: [""] } })).total,
        blankErrors,
      );
      assert.equal(
        (
          await query({
            error: { exclude_values: ["rewrite failed", "failed"] },
          })
        ).total,
        blankErrors,
      );
      assert.equal((await query({ error: { exclude_values: [""] } })).total, 3);
      assert.equal(
        (await query({ error: { not_in: ["rewrite failed", "failed"] } }))
          .total,
        0,
      );
      assert.equal(
        (await query({ validationScore: { include_values: [""] } })).total,
        fixtures.length,
      );
      assert.equal(
        (await query({ validationScore: { exclude_values: [""] } })).total,
        0,
      );
      for (const filter of [
        true,
        "TRUE",
        { eq: true },
        { in: ["TRUE"] },
        { in: [true] },
      ]) {
        const result = await query({
          isLicenseRequired: filter,
          licenseType: { contains: "License" },
        });
        assert.deepEqual(
          result.rows.map((row) => row.name),
          ["commercial"],
        );
      }
      const licenses = (await analyze("query", {
        filters: { licenseType: { contains: "License" } },
        columns: ["name", "isLicenseRequired"],
        sort: "isLicenseRequired",
        sort_direction: "asc",
      })) as { rows: { name: string; isLicenseRequired: string }[] };
      assert.deepEqual(
        licenses.rows.map((row) => [row.name, row.isLicenseRequired]),
        [
          ["driver", "FALSE"],
          ["commercial", "TRUE"],
        ],
      );
      const driverOnly = (await analyze("query", {
        filters: { name: "driver" },
        aggregation: "distinct_values",
        aggregation_column: "isLicenseRequired",
      })) as { aggregation_result: string[] };
      assert.deepEqual(driverOnly.aggregation_result, ["FALSE"]);
      assert.deepEqual(
        (
          await query({
            licenseType: { contains: "License" },
            isLicenseRequired: false,
          })
        ).rows.map((row) => row.name),
        ["driver"],
      );
      await assert.rejects(query({ _cohort: "unknown" }));
      // A population larger than the public filter list limit still has a
      // constant-size drill-down and a matching unpaginated total.
      await db.query(
        `INSERT INTO yp_live_workflow_records
        ("groupId","runId","recordType","recordId",identity,data)
        SELECT 2,$1,'job',i::text,'b:'||i,'{"isDegreeAbsolutelyRequired":true}'::jsonb
        FROM generate_series(1,10001) i`,
        { bind: [runId], transaction },
      );
      console.log(
        "Checking combined counts and drill-downs for 10,001 additional jobs.",
      );
      const values = async (offset: number, search?: string) =>
        (await analyze("query", {
          aggregation: "distinct_values",
          aggregation_column: "sourceRecordId",
          limit: 2000,
          offset,
          value_search: search,
        })) as { aggregation_result: string[]; has_more: boolean };
      const page = await values(0);
      assert.equal(page.aggregation_result.length, 100);
      assert.equal(page.has_more, true);
      const next = await values(100);
      assert.equal(
        new Set([...page.aggregation_result, ...next.aggregation_result]).size,
        200,
      );
      const last = await values(0, "9999");
      assert.deepEqual(last.aggregation_result, ["9999"]);
      assert.equal(last.has_more, false);
      assert.deepEqual((await values(0, "9999%")).aggregation_result, []);
      await tree("occupational_license_analysis");
      const combined = steps.get("lic_3")!;
      assert.equal(combined.count, 10001 + eligible.length + hidden.length);
      assert.ok(JSON.stringify(combined.filters).length < 200);
      assert.equal((await query(combined.filters)).total, combined.count);
      console.log(
        "Verified mandatory levels, license conflicts, research evidence and bulk drill-downs.",
      );
    });
  });
}
