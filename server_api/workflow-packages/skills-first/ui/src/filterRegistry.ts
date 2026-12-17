// Registry of the filterable fields the analysis "numbers" use, plus helpers
// to read a step's filter into checkbox selections and to rebuild a filter
// object from edited selections.
//
// Option lists are the canonical values from FILTER-CONTRACT.md so the panel
// can show ALL options (including ones not currently selected). Tooltips are
// authored from the project's methodology notes + the filter contract
// — plain-language "what this filter means in this context", no invented quotes.

import { glossary } from "./stateCopy";

export interface FieldMeta {
  /** Human label shown above the checkbox group. */
  label: string;
  /** Canonical option values for an enum field (omit for booleans). */
  options?: string[];
  /** True for TRUE/FALSE fields. */
  bool?: boolean;
  /** ⓘ tooltip text. */
  tooltip: string;
  /** Optional friendlier labels per raw option value. */
  optionLabels?: Record<string, string>;
  /** Inline-sentence connectors: text before/after the clickable chip, and the
   *  word shown in the chip when every option is selected (no constraint). */
  chip?: { pre?: string; post?: string; allWord?: string };
}

const BOOL = ["TRUE", "FALSE"];

// Canonical option lists (FILTER-CONTRACT.md §5)
const DEGREE_LEVELS = [
  "none", "High school", "Some college",
  "Associate's degree", "Bachelor's degree",
  "Master's degree", "Doctoral degree",
];

const COMBINED_MANUAL_DR = [
  "Explicit Associate's", "Associate's degree",
  "Explicit Bachelor's", "Bachelor's degree",
  "Explicit Graduate/Professional", "Master's degree", "Doctoral degree",
  "Higher Education Degree",
  "High school", "Some college",
  "No degree found", "Could Not Determine",
  "A license is not required - this may be used to substitute for work or educational requirements",
];

const DR_EDUCATION = [
  "Explicit Associate's", "Implicit Associate's",
  "Explicit Bachelor's", "Explicit Graduate/Professional",
  "No Degree Found", "Could Not Determine",
];

const DEGREE_REQUIREMENT_TYPE = [
  "Explicit Associate's", "Implicit Associate's",
  "Explicit Bachelor's", "Implicit Bachelor's",
  "Explicit Graduate/Professional",
];

const OFFICIAL_DOCUMENT = [
  "statute", "regulation", "classification", "policy",
  "courtDecision", "administrativeDecision", "jobPosting", "other",
];

export const FIELD_META: Record<string, FieldMeta> = {
  needsCollegeDegree: {
    label: "Job description mentions a college degree",
    bool: true,
    tooltip:
      "Whether the job description discusses a college or higher-education requirement at all. " +
      "A weak first-pass signal — it only means a degree is mentioned, not that it is required.",
    chip: { pre: "the description mentions a degree:", allWord: "either" },
  },
  mandatoryDegreeLevel: {
    label: "Highest required degree",
    options: DEGREE_LEVELS.slice(3),
    tooltip: "Only individual qualifications marked mandatory contribute. Preferred degrees are excluded.",
    chip: { pre: "with a required degree of", allWord: "any level" },
  },
  maximumDegreeRequirement: {
    label: "Maximum degree level in the job description",
    options: DEGREE_LEVELS,
    tooltip:
      "The highest degree mentioned, including preferred qualifications. Use the highest required degree to filter mandatory levels.",
    chip: { pre: "with a maximum degree of", allWord: "any level" },
  },
  isDegreeAbsolutelyRequired: {
    label: "Degree is absolutely required (no alternative path)",
    bool: true,
    tooltip:
      "The PRIMARY degree-barrier indicator: a higher-education degree is genuinely required with no alternative. " +
      "Prefer this over isDegreeMandatory, which also counts credential/license requirements and overcounts.",
    chip: { pre: "a degree is absolutely required:", allWord: "either" },
  },
  isDegreeDesirable: {
    label: "Degree or credential desirable",
    bool: true,
    tooltip: "The description explicitly favors a degree or credential.",
    chip: { pre: "degree or credential desirable:", allWord: "either" },
  },
  substitutionPossible: {
    label: "Experience can substitute for the degree",
    bool: true,
    tooltip:
      "Whether stated skills or experience can stand in for the degree. When this is TRUE the degree is not a hard " +
      "barrier; pair it with isDegreeAbsolutelyRequired=FALSE to find jobs with a genuine alternative path.",
    chip: { pre: "experience can substitute:", allWord: "either" },
  },
  hasAlternativeQualifications: {
    label: "Has alternative (non-degree) qualifications",
    bool: true,
    tooltip:
      "Whether the job allows non-degree paths to qualify (e.g. work experience). Note: this can read TRUE even when " +
      "a credential is mandatory, because of how the upstream prompt is scoped.",
    chip: { pre: "has alternative qualifications:", allWord: "either" },
  },
  // Wording comes from the state glossary (agency, reform programme).
  cscRevised: {
    get label() { return `Already revised by ${glossary().agency ?? "the state"}`; },
    bool: true,
    get tooltip() {
      const g = glossary();
      return `Whether ${g.agency ? `the ${g.agency}` : "the state"} already revised this specification under earlier reform efforts` +
        `${g.revision_program ? ` (${g.revision_program})` : ""}. Turn this off to focus on jobs not yet touched by reform.`;
    },
    get chip() { return { pre: `already ${glossary().agency_abbr ?? "state"}-revised:`, allWord: "either" }; },
  },
  isLicenseRequired: {
    label: "Requires an occupational license",
    bool: true,
    tooltip:
      "Whether the job requires a mandatory occupational license (driver's licenses are excluded automatically). " +
      "Licenses can carry a hidden degree prerequisite the job description never states.",
    chip: { pre: "requires an occupational license:", allWord: "either" },
  },
  includesDegreeRequirement: {
    label: "License itself requires a degree",
    bool: true,
    tooltip:
      "Whether the occupational license's own rules embed a degree requirement — the mechanism behind 'hidden' " +
      "degree barriers, where the law (not the posting) imposes the degree.",
    chip: { pre: "the license embeds a degree:", allWord: "either" },
  },
  combinedManualDR: {
    label: "Degree the license requires (manual + Deep Research)",
    options: COMBINED_MANUAL_DR,
    tooltip:
      "The authoritative degree level a license requires, after a human reconciled the AI 'Deep Research' finding. " +
      "This is the field the report trusts; the undergraduate values (associate's/bachelor's) are the reform-relevant set.",
    chip: { pre: "where the license requires", allWord: "any level" },
  },
  drEducationRequirement: {
    label: "Degree the license requires (Deep Research, pre-reconciliation)",
    options: DR_EDUCATION,
    tooltip:
      "The raw AI 'Deep Research' classification of the degree a license requires, before manual reconciliation. " +
      "Compare against combinedManualDR to see where manual review downgraded the automated finding.",
    chip: { pre: "Deep Research found", allWord: "anything" },
  },
  matchTypeForJobTitle: {
    label: "How the job title matched the law",
    options: ["exact", "partial"],
    tooltip:
      "How strongly the job title matched a statute/regulation. 'exact' is the strongest legal evidence; " +
      "'partial' matches need further confirmation.",
    optionLabels: { exact: "exact (strongest evidence)", partial: "partial (needs confirmation)" },
    chip: { pre: "matched", post: "to the title", allWord: "any way" },
  },
  degreeRequirementType: {
    label: "Degree level stated in the law",
    options: DEGREE_REQUIREMENT_TYPE,
    tooltip:
      "The degree level the statute/regulation imposes, and whether it is explicit or implied by the program named. " +
      "The associate's/bachelor's values define the legally-mandated undergraduate cohort.",
    chip: { pre: "mandating a", post: "degree", allWord: "degree of any level" },
  },
  typeOfDegreeRequirement: {
    label: "Source of the degree requirement",
    options: ["legalRequirement", "jobDescriptionRequirement", "other"],
    tooltip:
      "Whether the degree is imposed by law (legalRequirement), only by the job posting (jobDescriptionRequirement), " +
      "or something else. 'legalRequirement' is what makes a barrier non-discretionary.",
    chip: { pre: "imposed as a", allWord: "any source" },
  },
  mandatoryDegreeRequirementStatus: {
    label: "Is the legal degree mandate absolute?",
    options: ["isMandatory", "hasAlternativePathsToJob", "other"],
    tooltip:
      "Whether the law makes the degree mandatory or allows alternative paths to the job. 'isMandatory' is the " +
      "subset where the legal degree requirement cannot be substituted.",
    chip: { pre: "where the law makes it", allWord: "any status" },
  },
  typeOfOfficialDocument: {
    label: "Type of legal source",
    options: OFFICIAL_DOCUMENT,
    tooltip:
      "The kind of legal document the match came from. Statutes and regulations are the authoritative sources used " +
      "to decide whether a degree is legally mandated.",
    chip: { pre: "found in a", allWord: "any legal source" },
  },
};

/** Methodology notes for derived/reconciliation numbers that are NOT stated in
 *  the published report (so they must not carry a "Report" attribution). */
export const STEP_NOTE: Record<string, string> = {
  legal_reclassified: "This count compares license research with the reviewed classification for the same job in this run. The published report may cover a different population.",
};

/** Plain-language description of a NON-editable filter (presence checks and
 *  internal flags) so the full constraint set is visible in the sentence even
 *  though these terms can't yet be toggled. Returns null to skip a term. */
export function describeFixedFilter(field: string, value: unknown): string | null {
  if (field === "licenseDegreeBand")
    return Array.isArray((value as {in?: string[]})?.in) ? "degree level unspecified or conflicting" :
      value === "unspecified" ? "degree level unspecified" :
      value === "graduate" ? "graduate or professional degree" : "undergraduate degree";
  if (field === "licenseDegreeStatus")
    return value === "required" ? "license evidence requires a degree" :
      value === "not_required" ? "license evidence establishes a non-degree prerequisite" :
      "license prerequisites are unresolved";
  if (field === "findingStatus" && value === "known") return "reviewed evidence";
  if (field === "_noLegalResearchForTitle")
    return value ? "the job has no recorded legal findings" : "the job has at least one recorded legal finding";
  const v = value as { is_null?: boolean } | null;
  if (field === "jobTitleLegal" && v && typeof v === "object" && "is_null" in v)
    return v.is_null ? "with no legal-research row" : "on titles that have a legal-research row";
  if (field === "error" && v && typeof v === "object" && "is_null" in v)
    return v.is_null ? "with no recorded error" : "with a recorded error";
  return null;
}

/** Fields that aren't user-editable enums — presence checks, internal flags,
 *  free-text, or a named cohort from a combined step. They
 *  are preserved as the query "base" but not rendered as checkbox groups. */
const NON_EDITABLE = new Set(["error", "jobTitleLegal", "statedDegreeRequirement", "uniqueId", "titleCode", "licenseType"]);

export function isEditableField(field: string): boolean {
  if (field.startsWith("_")) return false;
  if (NON_EDITABLE.has(field)) return false;
  return field in FIELD_META;
}

export function optionsFor(field: string): string[] {
  const meta = FIELD_META[field];
  if (!meta) return [];
  if (meta.bool) return BOOL;
  return meta.options ?? [];
}

// Full-clause phrasing so a filter term reads as part of a sentence and flips
// meaning with the selection (e.g. isLicenseRequired yes → "require an
// occupational license", no → "do not require an occupational license").
const BOOL_PHRASE: Record<string, { yes: string; no: string; either: string }> = {
  needsCollegeDegree: { yes: "mention a college degree", no: "do not mention a college degree", either: "may mention a college degree" },
  isDegreeDesirable: { yes: "a degree or credential is preferred", no: "no degree or credential preference is stated", either: "a degree or credential may be preferred" },
  isDegreeAbsolutelyRequired: { yes: "a degree is absolutely required", no: "a degree is not absolutely required", either: "a degree may or may not be required" },
  substitutionPossible: { yes: "experience can substitute for the degree", no: "experience cannot substitute for the degree", either: "experience may substitute for the degree" },
  hasAlternativeQualifications: { yes: "alternative qualifications are allowed", no: "no alternative qualifications are allowed", either: "alternative qualifications may be allowed" },
  isLicenseRequired: { yes: "require an occupational license", no: "do not require an occupational license", either: "may require an occupational license" },
  includesDegreeRequirement: { yes: "the license itself requires a degree", no: "the license does not require a degree", either: "the license may require a degree" },
};

const ENUM_CLAUSE: Record<string, { pre: string; suf?: string }> = {
  mandatoryDegreeLevel: { pre: "require a highest degree of" },
  maximumDegreeRequirement: { pre: "have a maximum degree of" },
  combinedManualDR: { pre: "have a license requiring" },
  drEducationRequirement: { pre: "where Deep Research found" },
  matchTypeForJobTitle: { pre: "by an", suf: " title match" },
  degreeRequirementType: { pre: "where the law's degree level is" },
  typeOfDegreeRequirement: { pre: "imposed as a" },
  mandatoryDegreeRequirementStatus: { pre: "where the mandate is" },
  typeOfOfficialDocument: { pre: "found in a" },
};

function boolPhrase(field: string): { yes: string; no: string; either: string } | undefined {
  if (field === "cscRevised") {
    const by = glossary().agency_abbr ?? "the state";
    return { yes: `have already been revised by ${by}`, no: `have not yet been revised by ${by}`, either: `may or may not be ${glossary().agency_abbr ?? "state"}-revised` };
  }
  return BOOL_PHRASE[field];
}

/** The full inline clause for a field given its current selection. */
export function fieldClause(field: string, checked: Set<string>): string {
  const meta = FIELD_META[field];
  if (!meta) return "";
  const all = optionsFor(field);
  if (meta.bool) {
    if (!checked.size) return `No values selected for ${meta.label}`;
    const p = boolPhrase(field);
    const yes = checked.has("TRUE"), no = checked.has("FALSE");
    if (p) return yes && !no ? p.yes : no && !yes ? p.no : p.either;
    return chipSummary(field, checked);
  }
  const c = ENUM_CLAUSE[field] ?? { pre: "" };
  let val: string;
  if (checked.size === all.length) val = meta.chip?.allWord ?? "any";
  else if (checked.size === 0) val = "none";
  else {
    const labels = [...checked].map((o) => optionLabel(field, o));
    val = labels.length <= 2 ? labels.join(" or ") : `${labels[0]} +${labels.length - 1} more`;
  }
  return `${c.pre} ${val}${c.suf ?? ""}`.trim();
}

/** Per-number sentence template: report-prose with live count/total + inline
 *  filter dropdowns. Fixed (🔒) terms auto-append after the template. Steps
 *  without a template fall back to a generic dynamic clause-sentence. */
export type NarrToken = string | { count: true } | { total: true } | { field: string };

export const STEP_TEMPLATE: Record<string, NarrToken[]> = {
  lic_2: [{ count: true }, " of the ", { total: true }, " analyzed job descriptions ", { field: "isLicenseRequired" }, "."],
  lic_2b: [{ count: true }, " of the ", { total: true }, " licensed jobs ", { field: "isLicenseRequired" }, " but ", { field: "isDegreeAbsolutelyRequired" }, " in the description."],
  legal_jd_nostat: [{ count: true }, " of the ", { total: true }, " titles where ", { field: "isDegreeAbsolutelyRequired" }, " and they ", { field: "mandatoryDegreeLevel" }],
};

/** Short text shown inside a collapsed chip for the current selection. */
export function chipSummary(field: string, checked: Set<string>): string {
  const meta = FIELD_META[field];
  if (!meta) return "";
  const all = optionsFor(field);
  if (checked.size === all.length) return meta.chip?.allWord ?? "any";
  if (checked.size === 0) return "none";
  if (meta.bool) {
    const yes = checked.has("TRUE");
    const no = checked.has("FALSE");
    if (yes && !no) return "yes";
    if (no && !yes) return "no";
    return "either";
  }
  const labels = [...checked].map((v) => meta.optionLabels?.[v] ?? v);
  if (labels.length <= 2) return labels.join(" or ");
  return `${labels[0]} +${labels.length - 1} more`;
}

/** Friendly label for one option value. */
export function optionLabel(field: string, opt: string): string {
  const meta = FIELD_META[field];
  if (meta?.optionLabels?.[opt]) return meta.optionLabels[opt];
  if (meta?.bool) return opt === "TRUE" ? "yes" : "no";
  return opt === "" ? "(blank)" : opt;
}

type FilterVal = unknown;

/** Given a field's full option list and a step's filter value for that field,
 *  return the set of options that should appear "checked". */
export function checkedOptions(filterVal: FilterVal, allOptions: string[]): Set<string> {
  if (filterVal == null) return new Set(allOptions); // no constraint → all checked
  if (typeof filterVal === "object" && !Array.isArray(filterVal)) {
    const o = filterVal as Record<string, unknown>;
    if (Array.isArray(o.in)) return new Set((o.in as unknown[]).map(String));
    if (Array.isArray(o.not_in)) {
      const ex = new Set((o.not_in as unknown[]).map(String));
      return new Set(allOptions.filter((x) => !ex.has(x)));
    }
    if ("eq" in o) return new Set([String(o.eq)]);
    if ("neq" in o) return new Set(allOptions.filter((x) => x !== String(o.neq)));
    // is_null / contains / numeric ops aren't enum selections — treat as unconstrained
    return new Set(allOptions);
  }
  return new Set([String(filterVal)]); // scalar equality
}

/** Overlay only explicit edits. Even an original list containing every enum
 * value can exclude nulls, so untouched predicates must survive verbatim. */
export function buildFilters(
  base: Record<string, unknown>,
  selections: Record<string, { all: string[]; checked: Set<string> }>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [field, { all, checked }] of Object.entries(selections)) {
    if (checked.size === all.length && all.every(option => checked.has(option))) {
      delete out[field]; // all options → no constraint on this field
    } else {
      out[field] = { in: [...checked] };
    }
  }
  return out;
}

/** Collect the editable fields referenced by any step in a section. */
export function collectSectionFields(stepFilters: Array<Record<string, unknown> | null | undefined>): string[] {
  const seen = new Set<string>();
  const order: string[] = [];
  for (const f of stepFilters) {
    if (!f) continue;
    for (const field of Object.keys(f)) {
      if (isEditableField(field) && !seen.has(field)) {
        seen.add(field);
        order.push(field);
      }
    }
  }
  return order;
}
