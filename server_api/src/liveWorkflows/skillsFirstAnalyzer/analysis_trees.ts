// Analysis drill-down trees.
// Counts are computed live from the DB; reconciliation is data-driven.

import { AsyncLocalStorage } from "node:async_hooks";
import { countJobsForEach, executeQuery, type FilterValue } from "./query_engine.js";
import {
  ELIGIBLE_JOB,
  JOB_UG_MANDATORY as _F_JOB_UG_MANDATORY,
  LEGAL_MANDATE as _F_LEGAL_MANDATE,
  LEGAL_UG_NO_LICENSE as _F_LEGAL_UG_MANDATE_NO_LICENSE,
  LEGAL_UG_MANDATE,
  LICENSE_UG_MANDATE as _F_LICENSE_UG_MANDATE,
  LICENSE_DEGREE_ALL,
  LICENSE_DEGREE_BACHELORS_ONLY,
  partialLicenseParent,
  partialLicenseGroups,
  LICENSE_DEGREE_HS_OR_SOME_COLLEGE,
  LEGAL_DEGREE_UNDERGRADUATE_TYPES,
} from "./domain_filters.js";
// Published per-state report numbers (see "Published report numbers" in the README).
import REPORT_NUMBERS_ALL from "./report_numbers.json" with { type: "json" };
import { dataset } from "./db.js";

// ---------------------------------------------------------------------------
// Per-state report numbers (from data/report_numbers.json, inlined at build)
// ---------------------------------------------------------------------------

// "the NJ CSC" / "the state" in step descriptions.
const agencyShort = () => dataset().glossary.agency_abbr
  ? `the ${dataset().glossary.short} ${dataset().glossary.agency_abbr}`
  : "the state";

type ReportNumberEntry = { report_count?: number; label?: string };

const reportNumbers = (): Record<string, ReportNumberEntry> =>
  (REPORT_NUMBERS_ALL as Record<string, Record<string, ReportNumberEntry>>)[
    dataset().glossary.code
  ] || {};

function getReportCount(stepId: string): number | null {
  const e = reportNumbers()[stepId];
  return e && typeof e.report_count === "number" ? e.report_count : null;
}

function getReportLabel(stepId: string): string | null {
  const e = reportNumbers()[stepId];
  return e && typeof e.label === "string" ? e.label : null;
}

// ---------------------------------------------------------------------------
// Data structures
// ---------------------------------------------------------------------------

export interface AnalysisStep {
  id: string;
  question: string;
  description: string;
  filters: Record<string, FilterValue>;
  table_columns: string[];
  display_filters?: unknown;
  notes?: string | null;
  combine_step_ids?: string[];
  subtract_step_ids?: string[];
  children?: AnalysisStep[];
  report_count?: number | null;
  report_label?: string | null;
}

function step(s: AnalysisStep): AnalysisStep {
  // Counts and clickable filters must describe the same eligible population.
  s.filters = { ...s.filters, ...ELIGIBLE_JOB };
  return s;
}

// ---------------------------------------------------------------------------
// Shared column sets
// ---------------------------------------------------------------------------

const COLS_DEGREE = [
  "titleCode", "name", "mainCategory",
  "mandatoryDegreeLevel", "maximumDegreeRequirement", "isDegreeAbsolutelyRequired", "isDegreeDesirable",
  "substitutionPossible", "hasAlternativeQualifications",
];

const COLS_LICENSE = [
  "titleCode", "name", "mainCategory",
  "isLicenseRequired", "licenseType", "issuingAuthority",
  "combinedManualDR", "isDegreeAbsolutelyRequired",
];

const COLS_LICENSE_DEGREE = [
  "titleCode", "name", "mainCategory",
  "licenseType", "issuingAuthority", "combinedManualDR",
  "mandatoryDegreeLevel", "maximumDegreeRequirement", "isDegreeAbsolutelyRequired",
  "substitutionPossible",
];

const COLS_LEGAL = [
  "titleCode", "name", "mainCategory",
  "mandatoryDegreeLevel", "maximumDegreeRequirement", "isDegreeAbsolutelyRequired",
  "isLicenseRequired", "licenseType", "combinedManualDR",
  "findingStatus", "jobTitleLegal", "statedDegreeRequirement", "degreeRequirementType",
  "typeOfDegreeRequirement", "typeOfOfficialDocument",
  "matchTypeForJobTitle", "mandatoryDegreeRequirementStatus",
  "sourceUrl",
];

// ---------------------------------------------------------------------------
// Logic helpers (display-only AND/OR/NOT)
// ---------------------------------------------------------------------------

function logicAnd(...clauses: unknown[]): unknown {
  return { _and: clauses.filter((c) => c != null) };
}
function logicOr(...clauses: unknown[]): unknown {
  return { _or: clauses.filter((c) => c != null) };
}
function logicNot(clause: unknown): unknown {
  return { _not: clause };
}

// ---------------------------------------------------------------------------
// Legal-area shared filter constants
// ---------------------------------------------------------------------------

const _F_LEGAL_ROW = { jobTitleLegal: { is_null: false } } as Record<string, FilterValue>;
const _F_LEGAL_EXACT_MAND = { ..._F_LEGAL_MANDATE, matchTypeForJobTitle: "exact" } as Record<string, FilterValue>;
const _F_LEGAL_PARTIAL_MAND = { ..._F_LEGAL_MANDATE, matchTypeForJobTitle: "partial" } as Record<string, FilterValue>;
const _F_LEGAL_GAP_NOT_JD_ABSOLUTE = {
  ..._F_LEGAL_MANDATE,
  isDegreeAbsolutelyRequired: "FALSE",
} as Record<string, FilterValue>;
const _F_RECLASSIFIED = {
  isLicenseRequired: "TRUE",
  drEducationRequirement: { in: ["Explicit Bachelor's", "Explicit Associate's"] },
  wvuVsDeepresearchManualReview: "FALSE",
  licenseDegreeStatus: "not_required",
  error: { is_null: true },
} as Record<string, FilterValue>;

// ---------------------------------------------------------------------------
// Reconciliation: detect DR-vs-manual reclassifications from data
// ---------------------------------------------------------------------------

async function countReclassifiedTitles(filters: Record<string, FilterValue>): Promise<number> {
  const hit = prefetchedCount(filters);
  if (hit !== undefined) return hit;
  const result = await executeQuery({
    action: "query",
    aggregation: "count_unique",
    aggregation_column: "uniqueId",
    filters,
    dedupe: true,
  });
  return (result.aggregation_result as number) || 0;
}

interface ReclassifiedInfo {
  count: number;
  breakdown: Record<string, number>;
  description: string;
}

async function computeReclassifiedInfo(): Promise<ReclassifiedInfo> {
  const total = await countReclassifiedTitles({ ..._F_RECLASSIFIED });
  if (total === 0) return { count: 0, breakdown: {}, description: "" };

  const r = await executeQuery({
    action: "query",
    aggregation: "distinct_values",
    aggregation_column: "combinedManualDR",
    filters: { ..._F_RECLASSIFIED },
    dedupe: true,
  });
  const targetValues = (Array.isArray(r.aggregation_result) ? r.aggregation_result : []).filter(Boolean) as string[];

  await prefetchCounts(targetValues.map((val) => ({ ..._F_RECLASSIFIED, combinedManualDR: val })));
  const breakdown: Record<string, number> = {};
  for (const val of targetValues) {
    const filters = { ..._F_RECLASSIFIED, combinedManualDR: val };
    const cnt = await countReclassifiedTitles(filters);
    if (cnt > 0) breakdown[val] = cnt;
  }

  const parts = Object.entries(breakdown)
    .sort((a, b) => b[1] - a[1])
    .map(([val, cnt]) => `${cnt} to '${val}'`);
  const desc =
    `${total} licensed jobs were flagged by Deep Research (drEducationRequirement) ` +
    `as requiring an associate's or bachelor's degree, but manual reconciliation ` +
    `(combinedManualDR) reclassified them to a lower level: ${parts.join(", ")}.`;
  return { count: total, breakdown, description: desc };
}

// ---------------------------------------------------------------------------
// Tree builders
// ---------------------------------------------------------------------------

function buildDegreeTree(): AnalysisStep[] {
  const step_2a_i = step({
    id: "deg_2a_i",
    question: `Of those, how many were already revised by ${dataset().glossary.agency_abbr ?? "the state"}?`,
    description:
      `Job descriptions among the college-degree-required group that ${agencyShort()} ` +
      `has already rewritten as part of ${dataset().glossary.revision_program ?? "earlier reforms"}.`,
    filters: {
      isDegreeAbsolutelyRequired: "TRUE",
      mandatoryDegreeLevel: { in: ["Associate's degree", "Bachelor's degree"] },
      cscRevised: "TRUE",
    },
    table_columns: [...COLS_DEGREE, "cscRevised"],
  });

  const step_2a = step({
    id: "deg_2a",
    question: "How many require a college degree (associate's or bachelor's)?",
    description:
      "Subset requiring specifically an associate's or bachelor's degree, " +
      "as opposed to a graduate degree.",
    filters: {
      isDegreeAbsolutelyRequired: "TRUE",
      mandatoryDegreeLevel: { in: ["Associate's degree", "Bachelor's degree"] },
    },
    table_columns: COLS_DEGREE,
    children: [step_2a_i],
  });

  const step_2b = step({
    id: "deg_2b",
    question: "How many require a graduate degree (master's or doctoral)?",
    description:
      "Subset requiring a master's or doctoral degree. These positions " +
      "typically require specialized skills acquired through advanced education.",
    filters: {
      isDegreeAbsolutelyRequired: "TRUE",
      mandatoryDegreeLevel: { in: ["Master's degree", "Doctoral degree"] },
    },
    table_columns: COLS_DEGREE,
  });

  const step_2 = step({
    id: "deg_2",
    question: "How many contain explicit mandatory college or graduate degree requirements?",
    description:
      "Job descriptions where a higher education degree (associate's, bachelor's, " +
      "master's, or doctoral) is absolutely required — no alternative path exists.",
    filters: { isDegreeAbsolutelyRequired: "TRUE" },
    table_columns: COLS_DEGREE,
    children: [step_2a, step_2b],
  });

  const step_1 = step({
    id: "deg_1",
    question: "How many job descriptions are accessible for analysis?",
    description:
      "Job descriptions with no recorded processing error. " +
      "These are the rows eligible for degree analysis.",
    filters: { error: { is_null: true } },
    table_columns: COLS_DEGREE,
    notes: "Row count and unique title counts are computed live from the database.",
    children: [step_2],
  });

  return [step_1];
}

function buildLicenseTree(): AnalysisStep[] {
  const step_2a_i = step({
    id: "lic_2a_i",
    question: "Of those, how many are backed by licensing law that also requires a degree?",
    description:
      "Jobs where the licensing law itself mandates a higher education degree, " +
      "confirming the job description's degree requirement.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "TRUE",
      licenseDegreeStatus: "required",
    },
    table_columns: COLS_LICENSE_DEGREE,
  });

  const step_2a_ii_alpha = step({
    id: "lic_2a_ii_a",
    question: "Of those, how many require only an associate's or bachelor's degree?",
    description:
      "The description requires an undergraduate degree and the reconciled license evidence establishes a lower prerequisite.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "TRUE",
      licenseDegreeStatus: "not_required",
      mandatoryDegreeLevel: { in: ["Associate's degree", "Bachelor's degree"] },
    },
    table_columns: COLS_LICENSE_DEGREE,
  });

  const step_2a_ii = step({
    id: "lic_2a_ii",
    question: "How many are NOT governed by licensing laws that mandate a degree?",
    description:
      "Every license comparison indicates a non-degree prerequisite. Other restrictions may still apply.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "TRUE",
      licenseDegreeStatus: "not_required",
    },
    table_columns: COLS_LICENSE_DEGREE,
    children: [step_2a_ii_alpha],
  });

  const unresolved = step({
    id: "lic_2a_unresolved",
    question: "Which license prerequisites remain unresolved?",
    description: "The comparison is missing, inconclusive, unrecognized or conflicting.",
    filters: { isLicenseRequired: "TRUE", isDegreeAbsolutelyRequired: "TRUE", licenseDegreeStatus: "unresolved" },
    table_columns: COLS_LICENSE_DEGREE,
  });

  const step_2a = step({
    id: "lic_2a",
    question: "How many also explicitly require a higher education degree?",
    description:
      "Jobs with both a mandatory occupational license AND an explicit mandatory " +
      "degree requirement in the job description.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "TRUE",
    },
    table_columns: COLS_LICENSE_DEGREE,
    children: [step_2a_i, step_2a_ii, unresolved],
  });

  const step_2b_i_alpha = step({
    id: "lic_2b_i_a",
    question: "How many involve licensing laws requiring an associate's or bachelor's degree?",
    description: "Undergraduate-level hidden barriers via licensing law.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "FALSE",
      licenseDegreeStatus: "required",
      licenseDegreeBand: "undergraduate",
    },
    table_columns: COLS_LICENSE_DEGREE,
  });

  const step_2b_i_beta = step({
    id: "lic_2b_i_b",
    question: "How many involve licensing laws requiring a graduate degree?",
    description: "Hidden barriers with a stated graduate or professional prerequisite.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "FALSE",
      licenseDegreeStatus: "required",
      licenseDegreeBand: "graduate",
    },
    table_columns: COLS_LICENSE_DEGREE,
  });

  const step_misleading_ug = step({
    id: "lic_2b_i_c_1",
    question: "Of those, how many involve associate's or bachelor's degree licensing laws?",
    description:
      "Misleading-alternatives jobs where the licensing law requires an " +
      "associate's or bachelor's degree.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "FALSE",
      substitutionPossible: "TRUE",
      licenseDegreeStatus: "required",
      licenseDegreeBand: "undergraduate",
    },
    table_columns: COLS_LICENSE_DEGREE,
    notes: "Only New Jersey instructional certificates use the undergraduate exception for an unspecified higher education degree.",
  });

  const step_misleading_grad = step({
    id: "lic_2b_i_c_2",
    question: "How many involve graduate degree licensing laws?",
    description: "Misleading-alternatives jobs with graduate-level licensing law barriers.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "FALSE",
      substitutionPossible: "TRUE",
      licenseDegreeStatus: "required",
      licenseDegreeBand: "graduate",
    },
    table_columns: COLS_LICENSE_DEGREE,
  });

  const unspecifiedLevel = (misleading: boolean) => step({
    id: misleading ? "lic_2b_i_c_unspecified" : "lic_2b_i_unspecified",
    question: "How many license prerequisites require a degree with an unspecified or conflicting level?",
    description: "The evidence establishes a degree prerequisite but leaves its level undetermined.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "FALSE",
      ...(misleading ? { substitutionPossible: "TRUE" } : {}),
      licenseDegreeStatus: "required",
      licenseDegreeBand: { in: ["unspecified", "conflicting"] },
    },
    table_columns: COLS_LICENSE_DEGREE,
  });

  const step_2b_i_gamma = step({
    id: "lic_2b_i_c",
    question: "How many of the hidden-barrier jobs suggest alternative qualifications exist?",
    description:
      "These job descriptions include language suggesting applicants can use " +
      "work experience or other means to satisfy educational requirements. " +
      "Because the licensing law actually requires a degree, this language " +
      "may mislead applicants.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "FALSE",
      substitutionPossible: "TRUE",
      licenseDegreeStatus: "required",
    },
    table_columns: COLS_LICENSE_DEGREE,
    children: [step_misleading_ug, step_misleading_grad, unspecifiedLevel(true)],
  });

  const step_2b_i = step({
    id: "lic_2b_i",
    question: "How many have hidden degree barriers through licensing law?",
    description:
      "The job description allows a path without a degree, but the required license has a degree prerequisite.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "FALSE",
      licenseDegreeStatus: "required",
    },
    table_columns: COLS_LICENSE_DEGREE,
    children: [step_2b_i_alpha, step_2b_i_beta, unspecifiedLevel(false), step_2b_i_gamma],
  });

  const step_2b = step({
    id: "lic_2b",
    question: "How many licensed jobs allow a non-degree path in the description?",
    description: "The description may list a degree as an alternative to experience or other qualifications.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "FALSE",
    },
    table_columns: COLS_LICENSE,
    children: [step_2b_i],
  });

  const step_3 = step({
    id: "lic_3",
    question: "Total jobs requiring a degree (explicit + hidden via licensing)?",
    description:
      "Jobs in this run with an explicit mandatory degree requirement or a hidden degree barrier through licensing.",
    filters: { _cohort: "lic_3" },
    display_filters: logicOr(
      { isDegreeAbsolutelyRequired: "TRUE" },
      {
        isLicenseRequired: "TRUE",
        isDegreeAbsolutelyRequired: "FALSE",
        licenseDegreeStatus: "required",
      },
    ),
    table_columns: COLS_LICENSE_DEGREE,
    combine_step_ids: ["deg_2", "lic_2b_i"],
    notes: "This is a computed total: explicit degree jobs + hidden license barrier jobs.",
  });

  const step_2 = step({
    id: "lic_2",
    question: "How many require an occupational license?",
    description:
      "Job descriptions that include a mandatory occupational license requirement. " +
      "Excludes driver's licenses (general prerequisite, not professional credential). " +
      "Commercial Driver's License IS counted as occupational.",
    filters: { isLicenseRequired: "TRUE" },
    table_columns: COLS_LICENSE,
    notes: "A plain driver's license, in any spelling, is left out by the query engine.",
    children: [step_2a, step_2b],
  });

  const step_1 = step({
    id: "lic_1",
    question: "How many job descriptions are accessible for analysis?",
    description: "Total non-error job descriptions.",
    filters: { error: { is_null: true } },
    table_columns: COLS_LICENSE,
    children: [step_2, step_3],
  });

  return [step_1];
}

async function buildLegalTree(): Promise<AnalysisStep[]> {
  // --- Root 1: Universe ---
  const legal_u_alt = step({
    id: "legal_u_alt",
    question: "How many have findings that reference alternative paths to the job?",
    description:
      "mandatoryDegreeRequirementStatus = hasAlternativePathsToJob — legal analysis " +
      "identified possible non-degree or alternative routes.",
    filters: { ..._F_LEGAL_ROW, mandatoryDegreeRequirementStatus: "hasAlternativePathsToJob" },
    table_columns: COLS_LEGAL,
  });

  const legal_u_mand = step({
    id: "legal_u_mand",
    question: "How many jobs have a verified degree mandate in a statute or regulation?",
    description: "At least one reviewed statute or regulation establishes a mandatory degree as a legal requirement.",
    filters: { ..._F_LEGAL_MANDATE },
    table_columns: COLS_LEGAL,
  });

  const legal_u = step({
    id: "legal_u",
    question: "How many job title codes have at least one legal research result?",
    description:
      "Unique title codes with at least one row where jobTitleLegal is non-empty " +
      "(Policy Synth legal research output present). Multiple rows per title when " +
      "several sources were found.",
    filters: { ..._F_LEGAL_ROW },
    table_columns: COLS_LEGAL,
    notes: "Unique jobs with non-empty jobTitleLegal.",
    children: [legal_u_mand, legal_u_alt],
  });

  // --- Root 2: Part 1 ---
  const legal_jd_nostat = step({
    id: "legal_jd_nostat",
    question:
      "Of those, how many titles have no legal-research output at all (no non-empty " +
      "jobTitleLegal on any row for that job)?",
    description:
      "Subset of the parent cohort where `_noLegalResearchForTitle` holds: no row " +
      "for this job has non-empty jobTitleLegal. Title-level absence of " +
      "ingested legal findings — not the same as a row tagged jobDescriptionRequirement.",
    filters: { ..._F_JOB_UG_MANDATORY, _noLegalResearchForTitle: true },
    table_columns: COLS_LEGAL,
    notes:
      "Contrast legal_jd_jdreq: counting jobDescriptionRequirement on legal rows only " +
      "includes titles that already have legal output and can double-count semantics " +
      "when multiple rows per title mix JD-only and statute attributions.",
  });

  const legal_jd_jdreq = step({
    id: "legal_jd_jdreq",
    question:
      "Separately: how many have at least one legal row tracing the degree only to the job " +
      "description (jobDescriptionRequirement)?",
    description:
      "Row-level: non-empty jobTitleLegal and typeOfDegreeRequirement = " +
      "jobDescriptionRequirement.",
    filters: {
      ..._F_JOB_UG_MANDATORY,
      ..._F_LEGAL_ROW,
      typeOfDegreeRequirement: "jobDescriptionRequirement",
    },
    table_columns: COLS_LEGAL,
  });

  const legal_jd_hasrows = step({
    id: "legal_jd_hasrows",
    question: "How many of these jobs have at least one recorded legal finding?",
    description: "Jobs with a mandatory undergraduate degree and a recorded legal finding.",
    filters: { ..._F_JOB_UG_MANDATORY, _noLegalResearchForTitle: false },
    table_columns: COLS_LEGAL,
    notes: "Complement of legal_jd_nostat.",
  });

  const legal_jd = step({
    id: "legal_jd",
    question:
      "How many jobs have an explicit mandatory associate's or bachelor's requirement " +
      "in the job description?",
    description:
      "isDegreeAbsolutelyRequired=TRUE and mandatoryDegreeLevel is Associate's " +
      "or Bachelor's. Includes titles with or without legal-research rows — full " +
      "job-description cohort for this degree band.",
    filters: { ..._F_JOB_UG_MANDATORY },
    table_columns: COLS_LEGAL,
    children: [legal_jd_nostat, legal_jd_jdreq, legal_jd_hasrows],
  });

  // --- Root 3: Crosswalk Part 2 ---
  const legal_cross_jd_not_lic_other_legal = step({
    id: "legal_cross_jd_not_lic_other_legal",
    question:
      "Of those with a lower licensing prerequisite, how many have another " +
      "legal mandate requiring a degree?",
    description: "These jobs have a degree requirement supported by a statute or regulation outside licensing.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "TRUE",
      licenseDegreeStatus: "not_required",
      ..._F_LEGAL_MANDATE,
    },
    table_columns: COLS_LEGAL,
    notes:
      "Only reviewed statutes and regulations with supporting evidence qualify.",
  });

  const legal_cross_jd_not_lic_deg_prereq = step({
    id: "legal_cross_jd_not_lic_deg_prereq",
    question:
      "Of those, how many are not coded as having a college-degree prerequisite under " +
      "occupational licensing (manual license coding)?",
    description:
      "All eligible license comparisons establish a non-degree prerequisite.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "TRUE",
      licenseDegreeStatus: "not_required",
    },
    table_columns: COLS_LEGAL,
    notes:
      "Aligns with report 'No Matches (Part 2)': JD shows college + license, but " +
      "license-side coding may not show a college prerequisite.",
    children: [legal_cross_jd_not_lic_other_legal],
  });

  const legal_cross_lic_jd_deg = step({
    id: "legal_cross_lic_jd_deg",
    question: "How many jobs require both an occupational license and an explicit mandatory degree?",
    description:
      "Crosswalk for Part 2 of the legal report (license + explicit JD degree).",
    filters: { isLicenseRequired: "TRUE", isDegreeAbsolutelyRequired: "TRUE" },
    table_columns: COLS_LEGAL,
    notes: "A plain driver's license is left out by the query engine when isLicenseRequired=TRUE.",
    children: [legal_cross_jd_not_lic_deg_prereq],
  });

  // --- Root 4: Exact match + legal mandate ---
  const legal_ex_grad = step({
    id: "legal_ex_grad",
    question: "Of those, how many exclusively cite graduate/professional degree mandates?",
    description: "Requires an explicit graduate or professional mandate and no undergraduate mandate for this match type.",
    filters: { _cohort: "legal_ex_grad" },
    display_filters: "Jobs with an exact title match in a degree-mandating statute or regulation, excluding jobs that also have an undergraduate mandate.",
    table_columns: COLS_LEGAL,
    combine_step_ids: ["legal_ex"],
    subtract_step_ids: ["legal_ex_ug"],
    notes: "Findings with an unspecified degree level do not establish a graduate mandate.",
  });

  const legal_ex_ug_lic_bg_bach = step({
    id: "legal_ex_ug_lic_bg_bach",
    question: "Of those, how many have license coding that requires a bachelor's degree?",
    description: "Parent filters plus combinedManualDR in LICENSE_DEGREE_BACHELORS_ONLY.",
    filters: {
      ..._F_LEGAL_EXACT_MAND,
      degreeRequirementType: { in: LEGAL_DEGREE_UNDERGRADUATE_TYPES },
      isLicenseRequired: "TRUE",
      licenseDegreeStatus: "required",
      licenseDegreeBand: "undergraduate",
      combinedManualDR: { in: LICENSE_DEGREE_BACHELORS_ONLY },
    },
    table_columns: COLS_LEGAL,
  });

  const legal_ex_ug_lic_bg_hs_sc = step({
    id: "legal_ex_ug_lic_bg_hs_sc",
    question:
      "How many have license coding at high school or some college only " +
      "(disagreement crosswalk with general legal UG rows)?",
    description: "Parent filters plus combinedManualDR in LICENSE_DEGREE_HS_OR_SOME_COLLEGE.",
    filters: {
      ..._F_LEGAL_EXACT_MAND,
      degreeRequirementType: { in: LEGAL_DEGREE_UNDERGRADUATE_TYPES },
      isLicenseRequired: "TRUE",
      licenseDegreeStatus: "not_required",
      combinedManualDR: { in: LICENSE_DEGREE_HS_OR_SOME_COLLEGE },
    },
    table_columns: COLS_LEGAL,
  });

  const legal_ex_ug_lic_deg_prereq = step({
    id: "legal_ex_ug_lic_deg_prereq",
    question:
      "How many of these occupational licenses require a degree?",
    description: "Report: 6.",
    filters: {
      ..._F_LEGAL_EXACT_MAND,
      degreeRequirementType: { in: LEGAL_DEGREE_UNDERGRADUATE_TYPES },
      isLicenseRequired: "TRUE",
      licenseDegreeStatus: "required",
    },
    table_columns: COLS_LEGAL,
    notes: "Report: 6.",
  });

  const legal_ex_ug_lic_no_deg_prereq = step({
    id: "legal_ex_ug_lic_no_deg_prereq",
    question:
      "How many of these jobs have licensing coded at 'high school' but " +
      "legal research found 'implicit associate's'?",
    description: "Report: 4.",
    filters: {
      ..._F_LEGAL_EXACT_MAND,
      degreeRequirementType: "Implicit Associate's",
      isLicenseRequired: "TRUE",
      licenseDegreeStatus: "not_required",
      combinedManualDR: "High school",
    },
    table_columns: COLS_LEGAL,
    notes: "Report: 4.",
  });

  const legal_ex_ug_lic = step({
    id: "legal_ex_ug_lic",
    question: "How many of those also require an occupational license?",
    description:
      "Exact statute/reg match + Column BO undergraduate legal labels + isLicenseRequired=TRUE.",
    filters: {
      ..._F_LEGAL_EXACT_MAND,
      degreeRequirementType: { in: LEGAL_DEGREE_UNDERGRADUATE_TYPES },
      isLicenseRequired: "TRUE",
    },
    table_columns: COLS_LEGAL,
    children: [
      legal_ex_ug_lic_bg_bach,
      legal_ex_ug_lic_bg_hs_sc,
      legal_ex_ug_lic_deg_prereq,
      legal_ex_ug_lic_no_deg_prereq,
    ],
  });

  const legal_ex_ug_nolic = step({
    id: "legal_ex_ug_nolic",
    question: "How many have no occupational license — degree mandate from other law?",
    description: "Exact match cohort: UG legal mandate with isLicenseRequired=FALSE.",
    filters: {
      ..._F_LEGAL_EXACT_MAND,
      degreeRequirementType: { in: LEGAL_DEGREE_UNDERGRADUATE_TYPES },
      isLicenseRequired: "FALSE",
    },
    table_columns: COLS_LEGAL,
  });

  const legal_ex_ug = step({
    id: "legal_ex_ug",
    question: "Of those, how many cite an associate's or bachelor's (explicit or implicit) in law?",
    description: "degreeRequirementType in the four undergraduate legal labels.",
    filters: {
      ..._F_LEGAL_EXACT_MAND,
      degreeRequirementType: { in: LEGAL_DEGREE_UNDERGRADUATE_TYPES },
    },
    table_columns: COLS_LEGAL,
    children: [legal_ex_ug_lic, legal_ex_ug_nolic],
  });

  const legal_ex = step({
    id: "legal_ex",
    question:
      "How many jobs have an exact title match to a statute or regulation that imposes a " +
      "legally mandated degree requirement?",
    description:
      "Column BP: typeOfOfficialDocument in statute or regulation. " +
      "Column BQ: matchTypeForJobTitle = exact.",
    filters: { ..._F_LEGAL_EXACT_MAND },
    table_columns: COLS_LEGAL,
    children: [legal_ex_ug, legal_ex_grad],
  });

  // --- Root 5: Partial match + legal mandate ---
  const legal_pa_grad = step({
    id: "legal_pa_grad",
    question: "Of those, how many exclusively cite graduate/professional degree mandates?",
    description: "Requires an explicit graduate or professional mandate and no undergraduate mandate for this match type.",
    filters: { _cohort: "legal_pa_grad" },
    display_filters: "Jobs with a partial title match in a degree-mandating statute or regulation, excluding jobs that also have an undergraduate mandate.",
    table_columns: COLS_LEGAL,
    combine_step_ids: ["legal_pa"],
    subtract_step_ids: ["legal_pa_ug"],
    notes: "Report: 11.",
  });

  const legal_pa_ug_lic_bg_bach = step({
    id: "legal_pa_ug_lic_bg_bach",
    question: "Of those, how many have license coding that requires a bachelor's degree only?",
    description: "combinedManualDR in LICENSE_DEGREE_BACHELORS_ONLY.",
    filters: partialLicenseGroups.bachelors,
    table_columns: COLS_LEGAL,
    notes: "Report: 67.",
  });

  const legal_pa_ug_lic_bg_hs_sc = step({
    id: "legal_pa_ug_lic_bg_hs_sc",
    question: "How many have license coding at high school or some college?",
    description: "combinedManualDR in LICENSE_DEGREE_HS_OR_SOME_COLLEGE.",
    filters: partialLicenseGroups.lower,
    table_columns: COLS_LEGAL,
  });

  const legal_pa_ug_lic_bg_grad = step({
    id: "legal_pa_ug_lic_bg_grad",
    question: "How many have license coding that requires a graduate-level credential?",
    description: "A graduate or professional license prerequisite is recorded.",
    filters: partialLicenseGroups.graduate,
    table_columns: COLS_LEGAL,
    notes: "Report: 3.",
  });

  const legal_pa_ug_lic_bg_other = step({
    id: "legal_pa_ug_lic_bg_other",
    question: "How many licensed jobs have other, conflicting or missing license evidence?",
    description: "Partial matches outside all three resolved licensing groups, counted once per job.",
    filters: { _cohort: "legal_pa_ug_lic_bg_other" },
    display_filters: "All licensed partial matches with undergraduate legal mandates, excluding jobs in the bachelor's, high school or some college, and graduate groups.",
    combine_step_ids: ["legal_pa_ug_lic"],
    subtract_step_ids: ["legal_pa_ug_lic_bg_bach", "legal_pa_ug_lic_bg_hs_sc", "legal_pa_ug_lic_bg_grad"],
    table_columns: COLS_LEGAL,
  });

  const legal_pa_ug_lic = step({
    id: "legal_pa_ug_lic",
    question: "How many also require an occupational license?",
    description:
      "Partial statute/reg match + Column BO undergraduate + Column AG license required.",
    filters: partialLicenseParent,
    table_columns: COLS_LEGAL,
    notes: "Report: 92.",
    children: [legal_pa_ug_lic_bg_bach, legal_pa_ug_lic_bg_hs_sc, legal_pa_ug_lic_bg_grad, legal_pa_ug_lic_bg_other],
  });

  const legal_pa_ug_nolic = step({
    id: "legal_pa_ug_nolic",
    question: "How many have no license — other law imposes the degree?",
    description: "Report: 38 no-license partial-match jobs; UG filter narrows to 30.",
    notes: "Report: 30 of 38 'appear to require assoc/bach'.",
    filters: {
      ..._F_LEGAL_PARTIAL_MAND,
      degreeRequirementType: { in: LEGAL_DEGREE_UNDERGRADUATE_TYPES },
      isLicenseRequired: "FALSE",
    },
    table_columns: COLS_LEGAL,
  });

  const legal_pa_ug = step({
    id: "legal_pa_ug",
    question: "Of those, how many cite associate's or bachelor's (explicit or implicit) in law?",
    description: "Same four degreeRequirementType values as the exact-match UG branch.",
    filters: {
      ..._F_LEGAL_PARTIAL_MAND,
      degreeRequirementType: { in: LEGAL_DEGREE_UNDERGRADUATE_TYPES },
    },
    table_columns: COLS_LEGAL,
    children: [legal_pa_ug_lic, legal_pa_ug_nolic],
  });

  const legal_pa = step({
    id: "legal_pa",
    question:
      "How many jobs have a partial title match to a statute or regulation imposing a " +
      "legally mandated degree requirement?",
    description:
      "Column BP statute/regulation, BQ partial, BR/BS legalRequirement+isMandatory.",
    filters: { ..._F_LEGAL_PARTIAL_MAND },
    table_columns: COLS_LEGAL,
    children: [legal_pa_ug, legal_pa_grad],
  });

  // --- Combined: UG legal mandate without occupational license ---
  const legal_sum_nolic = step({
    id: "legal_sum_nolic",
    question: "Combined: jobs with undergraduate legal mandate but no occupational license?",
    description:
      "Report summary crosswalk: sum of unique titles in legal_ex_ug_nolic and " +
      "legal_pa_ug_nolic.",
    filters: { ..._F_LEGAL_UG_MANDATE_NO_LICENSE },
    table_columns: COLS_LEGAL,
    combine_step_ids: ["legal_ex_ug_nolic", "legal_pa_ug_nolic"],
    notes: "Live sum of legal_ex_ug_nolic + legal_pa_ug_nolic.",
  });

  const legal_gap_jd_not_explicit = step({
    id: "legal_gap_jd_not_explicit",
    question:
      "How many jobs show a mandatory legal degree in statute/regulation but the job " +
      "description does not mark the degree as absolutely required?",
    description:
      "Column AB FALSE on the job row, with at least one statute/regulation row " +
      "classified as legalRequirement and isMandatory.",
    filters: { ..._F_LEGAL_GAP_NOT_JD_ABSOLUTE },
    table_columns: COLS_LEGAL,
    notes: "Distinct job IDs; multiple legal rows per title still dedupe in aggregation.",
  });

  // --- Reclassified jobs (data-driven) ---
  const reclassInfo = await computeReclassifiedInfo();
  const hasReclassified = reclassInfo.count > 0;
  treeState().hasReconciliation = hasReclassified;

  const legal_reclassified = step({
    id: "legal_reclassified",
    question:
      "Which licensed jobs had their degree classification changed during manual reconciliation?",
    description: hasReclassified
      ? reclassInfo.description
      : "No reclassified jobs detected in this dataset.",
    filters: { ..._F_RECLASSIFIED },
    table_columns: [
      "titleCode", "name", "mainCategory",
      "licenseType", "issuingAuthority",
      "drEducationRequirement", "combinedManualDR", "manualMinimumEducationReq", "wvuVsDeepresearchManualReview",
      "wvuEducationRequirement",
    ],
    notes:
      "Reconciliation transparency step. Automatically shown when the dataset " +
      "has jobs where Deep Research and manual review disagree on degree level.",
  });

  let licUgDesc =
    "All licensed jobs where the licensing law requires an associate's or bachelor's degree.";
  if (hasReclassified) {
    licUgDesc +=
      ` Note: ${reclassInfo.count} additional licensed jobs were flagged by ` +
      "Deep Research as requiring UG degrees but were reclassified to lower levels " +
      "during manual review (see 'Reclassified' step for details).";
  }

  const legal_lic_ug_total = step({
    id: "legal_lic_ug_total",
    question:
      "How many jobs in this run require an associate's or bachelor's degree through occupational licensing?",
    description: licUgDesc,
    filters: {
      isLicenseRequired: "TRUE",
      licenseDegreeStatus: "required",
      licenseDegreeBand: "undergraduate",
    },
    table_columns: COLS_LEGAL,
    report_count: getReportCount("legal_lic_ug_total"),
    report_label: getReportLabel("legal_lic_ug_total"),
    // Reclassified jobs have a lower prerequisite and are outside this cohort.
  });

  const legal_total_mandated = step({
    id: "legal_total_mandated",
    question:
      "How many jobs in this run have a legally mandated college degree requirement?",
    description:
      "A license prerequisite or a reviewed statute or regulation establishes an undergraduate mandate. Each job counts once, including jobs with both.",
    filters: { _cohort: "legal_total_mandated" },
    display_filters: logicOr({ ..._F_LICENSE_UG_MANDATE }, { ...LEGAL_UG_MANDATE }),
    table_columns: COLS_LEGAL,
    combine_step_ids: ["legal_lic_ug_total", "legal_ex_ug", "legal_pa_ug"],
    report_count: getReportCount("legal_total_mandated"),
    report_label: getReportLabel("legal_total_mandated"),
  });

  const legal_gap_329_minus_229 = step({
    id: "legal_gap_329_minus_229",
    question:
      "How many undergraduate mandates lack a confirmed mandatory undergraduate degree in the job description?",
    description:
      "Jobs with an undergraduate mandate outside the mandatory undergraduate description cohort. This can include incomplete assessments.",
    filters: { _cohort: "legal_gap_329_minus_229" },
    display_filters: logicAnd(
      logicOr({ ..._F_LICENSE_UG_MANDATE }, { ...LEGAL_UG_MANDATE }),
      logicNot({ ..._F_JOB_UG_MANDATORY }),
    ),
    table_columns: COLS_LEGAL,
    combine_step_ids: ["legal_total_mandated"],
    subtract_step_ids: ["deg_2a"],
    report_count: getReportCount("legal_gap_329_minus_229"),
    report_label: getReportLabel("legal_gap_329_minus_229"),
  });

  const legal_lic_ug_no_jd_deg = step({
    id: "legal_lic_ug_no_jd_deg",
    question:
      "How many license jobs have an assoc/bach pre-requisite in licensing law but " +
      "the job description does NOT state a mandatory degree?",
    description: "The license has an undergraduate prerequisite and the description states no mandatory degree.",
    filters: {
      isLicenseRequired: "TRUE",
      isDegreeAbsolutelyRequired: "FALSE",
      licenseDegreeStatus: "required",
      licenseDegreeBand: "undergraduate",
    },
    table_columns: COLS_LEGAL,
    notes: "Report: 246.",
  });

  return [
    legal_u,
    legal_jd,
    legal_cross_lic_jd_deg,
    legal_ex,
    legal_pa,
    legal_sum_nolic,
    legal_gap_jd_not_explicit,
    legal_lic_ug_total,
    ...(hasReclassified ? [legal_reclassified] : []),
    legal_total_mandated,
    legal_gap_329_minus_229,
    legal_lic_ug_no_jd_deg,
  ];
}

const LEGAL_ANALYSIS_TREE_CONTEXT =
  "All counts are live distinct job IDs for the filters on each step. " +
  "Published counts are historical comparisons. Only same-job classification changes are counted as reclassifications. " +
  "Headline exact/partial steps match the report's Column BP restriction: " +
  "typeOfOfficialDocument in statute or regulation only, plus Columns BQ-BS " +
  "(match type, legalRequirement, isMandatory). " +
  "Undergraduate vs graduate children filter Column BO (degreeRequirementType); " +
  "the graduate-only cohort excludes jobs with an undergraduate mandate for that match type. " +
  "License crosswalks use Column AG (isLicenseRequired) and Column BG (combinedManualDR). " +
  "The final step flags Column AB FALSE titles that still have a mandatory legal degree " +
  "on a statute/reg row (implicit-mandate gap in the narrative).";

const TREE_DEFINITIONS: Record<string, { title: string; builder: () => AnalysisStep[] | Promise<AnalysisStep[]> }> = {
  job_description_analysis: { title: "Job Description Degree Analysis", builder: buildDegreeTree },
  occupational_license_analysis: { title: "Occupational License Analysis", builder: buildLicenseTree },
  legal_research_analysis: { title: "Legal Research Analysis", builder: buildLegalTree },
};

// ---------------------------------------------------------------------------
// Count computation
// ---------------------------------------------------------------------------

async function countUniqueTitles(filters: Record<string, FilterValue>): Promise<number> {
  const hit = prefetchedCount(filters);
  if (hit !== undefined) return hit;
  const r = await executeQuery({
    action: "query",
    aggregation: "count_unique",
    aggregation_column: "uniqueId",
    filters,
    dedupe: true,
  });
  return (r.aggregation_result as number) || 0;
}

// Per-request state. The data can change while the server runs, so nothing is
// kept between requests: a module-level cache would mix counts from before and
// after a reload. Keeping the state in an AsyncLocalStorage also isolates
// concurrent requests.
interface TreeRequestState {
  prefetched: Map<string, number>;
  hasReconciliation: boolean;
}

const _request = new AsyncLocalStorage<TreeRequestState>();

function treeState(): TreeRequestState {
  const st = _request.getStore();
  if (!st) throw new Error("Analysis-tree state used outside getAnalysisTree().");
  return st;
}

// Round trips: Postgres is remote, and one statement per step meant 12-171
// sequential statements per tree request. Each request prefetches the distinct counts of all its steps in one statement per tree (same WHERE, same result).
// TREE_PREFETCH=0 turns it off (one statement per step, as before).
function prefetchedCount(filters: Record<string, FilterValue>): number | undefined {
  return _request.getStore()?.prefetched.get(JSON.stringify(filters));
}

async function prefetchCounts(filterSets: Array<Record<string, FilterValue>>): Promise<void> {
  const cache = _request.getStore()?.prefetched;
  if (!cache || process.env.TREE_PREFETCH === "0") return;
  const todo = new Map<string, Record<string, FilterValue>>();
  for (const f of filterSets) {
    const key = JSON.stringify(f);
    if (!cache.has(key)) todo.set(key, f);
  }
  if (todo.size === 0) return;
  const sets = await countJobsForEach([...todo.values()]);
  [...todo.keys()].forEach((key, i) => cache.set(key, sets[i]));
}

function stepFilters(steps: AnalysisStep[], out: Array<Record<string, FilterValue>> = []) {
  for (const s of steps) {
    out.push(s.filters);
    stepFilters(s.children ?? [], out);
  }
  return out;
}

interface ComputedStep {
  id: string;
  question: string;
  description: string;
  filters: unknown;
  display_filters: unknown;
  count: number;
  parent_count: number | null;
  percentage: number | null;
  table_columns: string[];
  notes?: string | null;
  combine_step_ids?: string[];
  subtract_step_ids?: string[];
  db_count: number;
  report_count: number | null;
  report_label: string | null;
  reconciliation_delta: number | null;
  children: ComputedStep[];
}

async function computeStep(
  s: AnalysisStep,
  parentCount: number | null,
): Promise<ComputedStep> {
  const displayFilters = s.display_filters ?? s.filters;
  const count = await countUniqueTitles(s.filters);
  let percentage: number | null = null;
  if (parentCount && parentCount > 0) {
    percentage = Math.round((count / parentCount) * 1000) / 10;
  }

  const children: ComputedStep[] = [];
  for (const child of s.children ?? []) {
    children.push(await computeStep(child, count));
  }

  const reportCount = s.report_count ?? null;

  return {
    id: s.id,
    question: s.question,
    description: s.description,
    filters: s.filters,
    display_filters: displayFilters,
    count,
    parent_count: parentCount,
    percentage,
    table_columns: s.table_columns,
    notes: s.notes ?? null,
    combine_step_ids: s.combine_step_ids,
    subtract_step_ids: s.subtract_step_ids,
    db_count: count,
    report_count: reportCount,
    report_label: s.report_label ?? null,
    // State alone does not establish that this run used the published population.
    // Only legal_reclassified measures changes in this run.
    reconciliation_delta: null,
    children,
  };
}

export function getAnalysisTree(area: string): Promise<Record<string, unknown> | null> {
  const state: TreeRequestState = {
    prefetched: new Map(),
    hasReconciliation: false,
  };
  return _request.run(state, () => buildAnalysisTree(area));
}

async function buildAnalysisTree(area: string): Promise<Record<string, unknown> | null> {
  // hasOwn: "constructor", "__proto__" etc. are unknown areas, not Object.prototype members.
  const defn = Object.hasOwn(TREE_DEFINITIONS, area) ? TREE_DEFINITIONS[area] : undefined;
  if (!defn) return null;
  const st = treeState();


  const steps = await defn.builder();
  await prefetchCounts([{}, { error: { is_null: true } }, ...stepFilters(steps)]);

  const totalJobs = await countUniqueTitles({});
  const totalNonError = await countUniqueTitles({ error: { is_null: true } });

  const computedRoots: ComputedStep[] = [];
  for (const s of steps) {
    computedRoots.push(await computeStep(s, null));
  }

  const out: Record<string, unknown> = {
    area,
    title: defn.title,
    root_steps: computedRoots,
    total_jobs: totalJobs,
    total_non_error: totalNonError,
    dataset_state: dataset().glossary.code,
    dataset_state_name: dataset().glossary.name,
    has_reconciliation: st.hasReconciliation,
  };
  if (area === "legal_research_analysis") out.context = LEGAL_ANALYSIS_TREE_CONTEXT;
  return out;
}

export function getAvailableAreas(): string[] {
  return Object.keys(TREE_DEFINITIONS);
}
