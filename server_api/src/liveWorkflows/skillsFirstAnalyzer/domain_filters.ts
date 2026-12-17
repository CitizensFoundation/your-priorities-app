// Pre-built filter helpers and bucket constants.
import type { FilterValue } from "./query_engine.js";

export const DEGREE_LEVELS = [
  "none",
  "High school",
  "Some college",
  "Associate's degree",
  "Bachelor's degree",
  "Master's degree",
  "Doctoral degree",
];

export const LICENSE_DEGREE_UNDERGRADUATE = [
  "Explicit Bachelor's",
  "Bachelor's degree",
  "Associate's degree",
  "Explicit Associate's",
];

export const LICENSE_DEGREE_GRADUATE = [
  "Master's degree",
  "Doctoral degree",
  "Explicit Graduate/Professional",
];

export const LICENSE_DEGREE_ALL = [
  ...LICENSE_DEGREE_UNDERGRADUATE,
  ...LICENSE_DEGREE_GRADUATE,
  "Higher Education Degree", // Requires a degree, level generally unspecified.
];

export const LICENSE_DEGREE_BACHELORS_ONLY = [
  "Explicit Bachelor's",
  "Bachelor's degree",
];

export const LICENSE_DEGREE_HS_OR_SOME_COLLEGE = [
  "High school",
  "Some college",
];

export const LEGAL_DEGREE_UNDERGRADUATE_TYPES = [
  "Explicit Associate's",
  "Implicit Associate's",
  "Explicit Bachelor's",
  "Implicit Bachelor's",
];

export const LEGAL_DEGREE_GRADUATE_TYPES = ["Explicit Graduate/Professional"];

// Only reconciled non-degree levels establish a lower license prerequisite.
// An unsuccessful search or a missing comparison is not a determination.
export const LICENSE_NON_DEGREE = [
  ...LICENSE_DEGREE_HS_OR_SOME_COLLEGE,
  "No degree required",
];

type Filters = Record<string, FilterValue>;
export const ELIGIBLE_JOB: Filters = { error: { is_null: true } };
export const JOB_UG_MANDATORY: Filters = {
  ...ELIGIBLE_JOB,
  isDegreeAbsolutelyRequired: "TRUE",
  mandatoryDegreeLevel: { in: ["Associate's degree", "Bachelor's degree"] },
};
export const VERIFIED_FINDING: Filters = {
  ...ELIGIBLE_JOB,
  findingStatus: "known",
  evidenceQuote: { is_null: false },
  sourceUrl: { is_null: false },
};
export const LEGAL_MANDATE: Filters = {
  ...VERIFIED_FINDING,
  jobTitleLegal: { is_null: false },
  typeOfOfficialDocument: { in: ["statute", "regulation"] },
  mandatoryDegreeRequirementStatus: "isMandatory",
  typeOfDegreeRequirement: "legalRequirement",
};
export const LEGAL_UG_MANDATE: Filters = {
  ...LEGAL_MANDATE,
  matchTypeForJobTitle: { in: ["exact", "partial"] },
  degreeRequirementType: { in: LEGAL_DEGREE_UNDERGRADUATE_TYPES },
};
export const LEGAL_UG_NO_LICENSE: Filters = {
  ...LEGAL_UG_MANDATE,
  isLicenseRequired: "FALSE",
};
export const LICENSE_UG_MANDATE: Filters = {
  ...ELIGIBLE_JOB,
  isLicenseRequired: "TRUE",
  licenseDegreeStatus: "required",
  licenseDegreeBand: "undergraduate",
};

// The partial-match license crosswalk and its remainder use exactly the
// same parent and sibling predicates, including the reviewed legal evidence.
export const partialLicenseParent: Filters = {
  ...LEGAL_MANDATE,
  matchTypeForJobTitle: "partial",
  degreeRequirementType: { in: LEGAL_DEGREE_UNDERGRADUATE_TYPES },
  isLicenseRequired: "TRUE",
};
export const partialLicenseGroups: Record<
  "bachelors" | "lower" | "graduate",
  Filters
> = {
  bachelors: {
    ...partialLicenseParent,
    licenseDegreeStatus: "required",
    licenseDegreeBand: "undergraduate",
    combinedManualDR: { in: LICENSE_DEGREE_BACHELORS_ONLY },
  },
  lower: {
    ...partialLicenseParent,
    licenseDegreeStatus: "not_required",
    combinedManualDR: { in: LICENSE_DEGREE_HS_OR_SOME_COLLEGE },
  },
  graduate: {
    ...partialLicenseParent,
    licenseDegreeStatus: "required",
    licenseDegreeBand: "graduate",
  },
};

// Named, server-owned predicates are shared by counts and drill-downs. A
// subtraction excludes the entire business identity, even across source rows.
const mandates = [LICENSE_UG_MANDATE, LEGAL_UG_MANDATE];
function graduateOnly(matchTypeForJobTitle: string) {
  const match = { ...LEGAL_MANDATE, matchTypeForJobTitle };
  return {
    any: [
      { ...match, degreeRequirementType: { in: LEGAL_DEGREE_GRADUATE_TYPES } },
    ],
    exclude: [
      {
        ...match,
        degreeRequirementType: { in: LEGAL_DEGREE_UNDERGRADUATE_TYPES },
      },
    ],
  };
}
export const cohorts: Record<string, { any: Filters[]; exclude?: Filters[] }> =
  {
    lic_3: {
      any: [
        { isDegreeAbsolutelyRequired: "TRUE" },
        {
          isLicenseRequired: "TRUE",
          isDegreeAbsolutelyRequired: "FALSE",
          licenseDegreeStatus: "required",
        },
      ],
    },
    legal_ex_grad: graduateOnly("exact"),
    legal_pa_grad: graduateOnly("partial"),
    legal_pa_ug_lic_bg_other: {
      any: [partialLicenseParent],
      exclude: Object.values(partialLicenseGroups),
    },
    legal_total_mandated: { any: mandates },
    legal_gap_329_minus_229: { any: mandates, exclude: [JOB_UG_MANDATORY] },
  };
