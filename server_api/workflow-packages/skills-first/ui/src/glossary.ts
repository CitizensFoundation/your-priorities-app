// Glossary: what the terms and every field of the analyzer mean, in plain
// language. Field meanings follow the filter contract (docs/FILTER-CONTRACT.md:
// §2 headers, §5 allowed values, §9 the PolicySynth prompt behind each field).
// The same text feeds the Glossary view and the column-header tooltips.

export interface GlossaryTerm {
  term: string;
  meaning: string;
}

export interface GlossaryField {
  /** Column name in the analyzer's database and API. */
  key: string;
  /** Column header in the PolicySynth master sheet, when it differs from `key`. */
  header?: string;
  /** Name shown in the analyzer's table or detail panel. */
  label: string;
  meaning: string;
  /** Allowed or typical values. */
  values?: string;
}

export interface GlossaryGroup {
  title: string;
  intro: string;
  fields: GlossaryField[];
}

export const GLOSSARY_TERMS: GlossaryTerm[] = [
  {
    term: "Job description / job specification",
    meaning:
      "The state's official text for a job class: what the job does and what it requires. PolicySynth reads it to answer the questions behind most fields below.",
  },
  {
    term: "Title code (job class code)",
    meaning:
      "The state's identifier for a job class. Some states reuse a code for several job titles. The analyzer counts distinct Unique IDs.",
  },
  {
    term: "Mandatory (absolutely required) degree",
    meaning:
      "A college degree without which the job cannot be filled: no experience or other qualification can take its place. In the analyzer this is the field \"Degree Required\" (isDegreeAbsolutelyRequired = TRUE). Where a state separates legal requirements from desirable qualifications, as Washington does, only a degree that is a legal requirement counts as mandatory.",
  },
  {
    term: "Desired (preferred) degree",
    meaning:
      "A degree the job description lists as desirable or preferred, not as required. It does not count as a mandatory requirement. A separate field to track desired degrees is planned.",
  },
  {
    term: "Maximum degree requirement",
    meaning:
      "The highest degree level the job description names, from none to doctoral. Naming a degree does not mean it is required; whether it is required is a separate field.",
  },
  {
    term: "Alternative qualifications / substitution",
    meaning:
      "Other ways to qualify for the job instead of the degree, such as years of experience or a non-degree credential (\"or equivalent experience\").",
  },
  {
    term: "Occupational license",
    meaning:
      "A professional license or certification the job requires, such as a nursing or engineering license. A driver's license is not an occupational license.",
  },
  {
    term: "Hidden degree barrier",
    meaning:
      "The required occupational license has a degree prerequisite even though the job description allows applicants to qualify without a degree. The description may list a degree as one option.",
  },
  {
    term: "Legal requirement vs job description requirement",
    meaning:
      "A legal requirement is set by a statute or regulation, so the state cannot drop it on its own. A job description requirement exists only in the job description, so the state can change it.",
  },
  {
    term: "Exact and partial match",
    meaning:
      "How closely a job title matched a title or occupation named in a law: exactly (strongest evidence) or only partly (needs confirmation).",
  },
  {
    term: "Deep Research (DR)",
    meaning:
      "PolicySynth's automated research that reads official license sources (statutes, regulations, licensing boards) to find the education a license requires.",
  },
  {
    term: "WVU licensing database",
    meaning:
      "The West Virginia University Knee Regulatory Research Center's annual licensing database (2025 snapshot), used as a reference to check Deep Research results.",
  },
  {
    term: "Manual review",
    meaning:
      "A person's check of a license result where the WVU database and Deep Research disagree. The reviewed value goes into \"Combined Manual & DR\".",
  },
  {
    term: "Rows vs jobs",
    meaning:
      "Legal research adds one row per legal finding, so one job can span several rows. Each distinct job contributes once to a count, using its Unique ID.",
  },
  {
    term: "Error rows",
    meaning:
      "Jobs with a processing error, including a failed rewrite. They remain available in All data and are excluded from analysis counts.",
  },
  {
    term: "TRUE / FALSE / blank",
    meaning:
      "Yes/no fields hold TRUE or FALSE. A blank cell means no answer: the available evidence did not establish an answer, or the analysis is incomplete.",
  },
  {
    term: "Reconciliation",
    meaning:
      "A comparison of the original research and reviewed license classification for the same job. Published report figures are separate historical comparisons.",
  },
];

const DEGREE_LEVELS = "none, High school, Some college, Associate's degree, Bachelor's degree, Master's degree, Doctoral degree";
const CHECK_VALUES = "pass, fail, n/a (the check did not apply)";

export const GLOSSARY_GROUPS: GlossaryGroup[] = [
  {
    title: "Job details",
    intro: "Passed through from the state's own job data. Codes mean what the state's data says; the examples are from New Jersey.",
    fields: [
      { key: "agentId", label: "Agent ID", meaning: "PolicySynth's internal ID for the analysis run." },
      { key: "uniqueId", label: "Unique ID", meaning: "Identifies the job across its findings using the jurisdiction, title and class or title code." },
      { key: "titleCode", label: "Code / Title Code", meaning: "The state's identifier for the job class. Kept as text, so leading zeros stay (04173, not 4173)." },
      { key: "variant", label: "Variant", meaning: "A variant of the job title in the state's data, such as a specialty (New Jersey: \"INFORMATION SYSTEMS\", \"PROCUREMENT\")." },
      { key: "classOfService", label: "Class of Service", meaning: "The civil-service class of the job, as coded by the state (New Jersey uses one letter, such as C or U)." },
      { key: "workWeek", label: "Work Week", meaning: "The job's work-week code or hours, as coded by the state (New Jersey: 35, 40, NL, NE and others)." },
      { key: "bargainUnit", label: "Bargaining Unit", meaning: "The union bargaining unit that covers the job, as coded by the state." },
      { key: "classCode", label: "Class Code", meaning: "The state's class number for the job (New Jersey: a two-digit code)." },
      { key: "salaryRange", label: "Salary Range", meaning: "The job's pay range or grade, as coded by the state." },
      { key: "workMonth", label: "Work Month", meaning: "Months worked per year (12 or 10 in New Jersey)." },
      { key: "deptCode", label: "Dept Code", meaning: "The department code of the job, as coded by the state." },
      { key: "deptName", label: "Department", meaning: "Department name added by the analyzer from the department code. It is inferred from job titles, not from an official list, so treat it as an approximation." },
      { key: "url", label: "Job Spec URL", meaning: "Link to the published job description that PolicySynth read." },
      { key: "name", label: "Job Title", meaning: "The job title." },
      { key: "classification", label: "Classification", meaning: "An education type pre-assigned to the job in the input data. Empty in the New Jersey data." },
      { key: "error", label: "Error", meaning: "A failure during processing, including document retrieval, analysis, validation or rewriting. Failed records are excluded from analysis counts.", values: "blank or an error message" },
      { key: "multiLevelJob", label: "Multi-level Job", meaning: "TRUE when one job title covers several levels (for example \"Accountant 1/2/3\"), which can have different education requirements.", values: "TRUE, FALSE" },
      { key: "cscRevised", label: "Already Revised", meaning: "TRUE when the state already revised this job description under an earlier reform (New Jersey: revisions by the Civil Service Commission). Blank for states without such a reform.", values: "TRUE, FALSE" },
      { key: "notes", label: "Notes", meaning: "Notes passed through from the input data." },
      { key: "mainCategory", label: "Category", meaning: "The job's occupational category from the input data (New Jersey: codes such as occp_professional)." },
      { key: "subCategory", label: "Sub-Category", meaning: "The job's occupational sub-category from the input data (New Jersey: codes such as OG16)." },
    ],
  },
  {
    title: "Degree status",
    intro: "Step 1 of PolicySynth: does the job description talk about a college degree, and which level.",
    fields: [
      { key: "needsCollegeDegree", label: "Needs Degree", meaning: "TRUE when the job description mentions a college degree or other higher education at all. Mentioning is not requiring; see \"Degree Required\".", values: "TRUE, FALSE" },
      { key: "mandatoryDegreeLevel", label: "Highest Required", meaning: "The highest degree marked mandatory in an individual education requirement. A higher preferred degree does not change this level." },
      { key: "maximumDegreeRequirement", label: "Max Degree", meaning: "The highest degree level the job description names.", values: DEGREE_LEVELS },
      { key: "includesMultipleJobLevelsWithDifferentEducationalRequirements", label: "Levels with different education", meaning: "TRUE when the job description covers several job levels with different education requirements.", values: "TRUE, FALSE" },
      { key: "educationRequirements", label: "Education Req.", meaning: "The education requirements found, each with the quote from the job description that shows it." },
    ],
  },
  {
    title: "Is the degree mandatory",
    intro: "Step 3 of PolicySynth: is a degree required, or are there other ways in.",
    fields: [
      { key: "isDegreeAbsolutelyRequired", label: "Degree Required", meaning: "The main degree-barrier field. TRUE when a higher-education degree is absolutely required, with no alternative path. This is the field the analyzer counts as a mandatory degree.", values: "TRUE, FALSE" },
      { key: "isDegreeMandatory", label: "Mandatory (degrees+creds)", meaning: "TRUE when a degree OR another credential is mandatory. Because it also counts credentials, it overcounts degree requirements; use \"Degree Required\" instead.", values: "TRUE, FALSE" },
      { key: "isDegreeDesirable", label: "Degree Desirable", meaning: "TRUE when the description explicitly favors a degree or credential. FALSE when it states no such preference. A job can require one qualification and prefer another. A blank means the review is unavailable.", values: "TRUE, FALSE" },
      { key: "hasAlternativeQualifications", label: "Alternatives", meaning: "TRUE when the job description accepts qualifications other than the degree, such as work experience or a non-degree credential.", values: "TRUE, FALSE" },
      { key: "alternativeQualifications", label: "Alternative Qualifications", meaning: "The alternatives found, as listed in the job description." },
      { key: "multipleQualificationPaths", label: "Multiple Paths", meaning: "TRUE when applicants can qualify in more than one way: with the degree or with other qualifications.", values: "TRUE, FALSE" },
      { key: "substitutionPossible", label: "Substitution", meaning: "TRUE when specific skills or other qualifications could substitute for the degree.", values: "TRUE, FALSE" },
      { key: "degreeRequirementExplanation", label: "Degree Explanation", meaning: "PolicySynth's explanation of whether and why a degree is required." },
      { key: "bothTrueExplanation", label: "Both-TRUE Explanation", meaning: "Explanation written only when \"Mandatory (degrees+creds)\" and \"Alternatives\" are both TRUE, which looks contradictory." },
      { key: "bothFalseExplanation", label: "Both-FALSE Explanation", meaning: "Explanation written only when \"Mandatory (degrees+creds)\" and \"Alternatives\" are both FALSE." },
    ],
  },
  {
    title: "License",
    intro: "Step 4 of PolicySynth: does the job require a professional license that may itself require a degree.",
    fields: [
      { key: "isLicenseRequired", label: "Occupational License", meaning: "TRUE when the job requires an occupational license. Ordinary driver’s licenses are excluded. Commercial driver’s licenses count as occupational.", values: "TRUE, FALSE" },
      { key: "licenseType", label: "License Type", meaning: "A short name for the license type (for example \"Registered Nurse License\"), with one spelling per type." },
      { key: "licenseDescription", label: "License Description", meaning: "The job description's own words about the license requirement." },
      { key: "issuingAuthority", label: "Issuing Authority", meaning: "Who issues the license, from the job description or general knowledge." },
      { key: "includesDegreeRequirement", label: "License Needs Degree", meaning: "TRUE when getting the license itself requires a degree. This is how a hidden degree barrier arises.", values: "TRUE, FALSE" },
    ],
  },
  {
    title: "Barriers, checks and readability",
    intro: "Steps 5 to 8 of PolicySynth: barriers for applicants without a degree, consistency checks between the answers above, and how hard the job description is to read.",
    fields: [
      { key: "barriersToNonDegreeApplicants", label: "Barriers", meaning: "Obstacles the job description states or suggests for applicants without a college degree, or \"No barriers found\"." },
      { key: "cscRevisedConsistency", label: "Check: already revised", meaning: "For jobs already revised by the earlier reform: do the answers show alternatives and no mandatory degree?", values: CHECK_VALUES },
      { key: "requiredAlternativeExplanationConsistency", label: "Check: explanation present", meaning: "When \"Mandatory (degrees+creds)\" and \"Alternatives\" agree (both TRUE or both FALSE), is the matching explanation filled in? Fails when they disagree.", values: CHECK_VALUES },
      { key: "barriersToNonDegreeApplicantsConsistency", label: "Check: barriers", meaning: "When the barriers text mentions a degree, do the degree answers back it up and do the alternatives match the job description?", values: CHECK_VALUES },
      { key: "licenseIncludesDegreeRequirementConsistency", label: "Check: license degree", meaning: "When the license requires a degree, do the degree answers reflect that?", values: CHECK_VALUES },
      { key: "alternativesIfTrueConsistency", label: "Check: alternatives listed", meaning: "When alternatives exist, are they listed, is substitution possible, and is there an explanation?", values: CHECK_VALUES },
      { key: "degreeMandatoryConsistency", label: "Check: mandatory fields agree", meaning: "Do \"Mandatory (degrees+creds)\" and \"Degree Required\" agree? They often differ by design, because the first also counts credentials.", values: CHECK_VALUES },
      { key: "alternativeQualificationsConsistency", label: "Check: alternatives agree", meaning: "Do \"Alternatives\" and \"Multiple Paths\" agree?", values: CHECK_VALUES },
      { key: "educationRequirementsConsistency", label: "Check: education", meaning: "When the education requirements name a college degree, do the degree answers reflect it?", values: CHECK_VALUES },
      { key: "needsCollegeDegreeConsistency", label: "Check: needs degree", meaning: "When \"Needs Degree\" is TRUE, are education requirements listed, and is the degree either required or matched by listed alternatives?", values: CHECK_VALUES },
      { key: "difficultPassages", label: "Difficult Passages", meaning: "The passages of the job description that are hardest to read." },
      { key: "readabilityLevel", label: "Readability", meaning: "The education level a reader needs to fully understand the job description.", values: "No Education Requirement, High School, Some College (but no degree), Associate's Degree, Bachelor's Degree, Master's or Doctoral Degree" },
      { key: "fleschKincaidGrade", label: "FK Grade", meaning: "The Flesch-Kincaid grade level of the job description: about the U.S. school grade needed to read it. Computed by formula, not by AI." },
      { key: "validationScore", label: "Validation Score", meaning: "How many of the nine checks above passed (0 to 9)." },
    ],
  },
  {
    title: "License cross-reference",
    intro: "For licensed jobs: what the license itself requires, from Deep Research, the WVU licensing database and manual review.",
    fields: [
      { key: "skillsFirstLicenceType", header: "Skills First Licence Type", label: "Skills First License", meaning: "The license type carried over from \"License Type\"." },
      { key: "matchingWVUProfession", header: "Matchin WVU Profession", label: "WVU Profession", meaning: "The matching profession in the WVU licensing database." },
      { key: "wvuEducationRequirement", header: "WVU Education Requirement", label: "WVU Education Req.", meaning: "The education the WVU database lists for that profession." },
      { key: "drEducationRequirement", header: "DR Education Requirement", label: "DR Education Req.", meaning: "The degree the license requires according to Deep Research, before manual review. \"Implicit\" means the degree is not named but a required program implies it.", values: "Explicit Associate's, Implicit Associate's, Explicit Bachelor's, Explicit Graduate/Professional, No Degree Found, Could Not Determine" },
      { key: "drResultMatchingWVU", header: "DR result is likely Matching to WVU", label: "DR Matches WVU", meaning: "TRUE when Deep Research and the WVU database agree.", values: "TRUE, FALSE" },
      { key: "explanationDRvsWVU", header: "Explanation DR compared to WVU", label: "DR vs WVU Explanation", meaning: "Why Deep Research and the WVU database agree or differ." },
      { key: "manualMinimumEducationReq", header: "Manual Minimum Education Req.", label: "Manual Min. Education", meaning: "The minimum education a reviewer found for the license." },
      { key: "licenseDegreeBand", label: "License Degree Level", meaning: "A general higher education requirement leaves the level unspecified. When comparisons disagree on the level, the analyzer counts the degree requirement and marks the level as conflicting. For New Jersey instructional certificates, the analyzer follows the report's convention and counts it as undergraduate.", values: "undergraduate, graduate, unspecified, conflicting" },
      { key: "combinedManualDR", header: "Combined Manual & DR", label: "License Degree (final)", meaning: "The final degree requirement of the license after manual review. This is the license field the analyzer's counts use.", values: "Explicit Associate's, Associate's degree, Explicit Bachelor's, Bachelor's degree, Explicit Graduate/Professional, Master's degree, Doctoral degree, Higher Education Degree, High school, Some college, No degree found, Could Not Determine, A license is not required - this may be used to substitute for work or educational requirements" },
      { key: "drVsManualMatching", header: "DR Vs Manual Matching", label: "DR vs Manual Match", meaning: "TRUE when Deep Research and the manual review agree.", values: "TRUE, FALSE" },
      { key: "wvuVsDeepresearchManualReview", header: "WVU VS Deepresearch requiring manual review", label: "Needs Manual Review", meaning: "Set when the WVU database and Deep Research disagree, so a person had to review the license." },
      { key: "recommendedAction", header: "Recommended Action", label: "Recommended Action", meaning: "The recommended next step for the job, from manual review." },
      { key: "sourceLink", header: "Source link", label: "License Source", meaning: "Link to the official source Deep Research used for the license." },
      { key: "notesLegal", header: "Notes", label: "Reviewer Notes", meaning: "Reviewer notes on the license result." },
    ],
  },
  {
    title: "Legal research",
    intro: "For jobs that ask for a college degree: is the degree set by law? One row per legal finding.",
    fields: [
      { key: "jobTitleLegal", header: "Job Title", label: "Legal Job Title", meaning: "The job title that was searched for in the laws." },
      { key: "statedDegreeRequirement", header: "Stated Degree Requirement", label: "Stated Degree Req.", meaning: "The degree requirement as the legal source states it." },
      { key: "degreeRequirementType", header: "Degree Requirement Type", label: "Degree Req. Type", meaning: "The degree level the law sets. \"Explicit\" means the law names the degree; \"Implicit\" means a required program or higher degree implies it.", values: "Explicit Associate's, Implicit Associate's, Explicit Bachelor's, Implicit Bachelor's, Explicit Graduate/Professional" },
      { key: "typeOfOfficialDocument", header: "Type Of Official Document", label: "Document Type", meaning: "The kind of source the finding comes from. Statutes and regulations are the binding ones.", values: "statute, regulation, classification, policy, courtDecision, administrativeDecision, jobPosting, other" },
      { key: "matchTypeForJobTitle", header: "Match Type For Job Title", label: "Match Type", meaning: "Whether the job title matched the title in the law exactly (strongest evidence) or only partly (needs confirmation).", values: "exact, partial" },
      { key: "typeOfDegreeRequirement", header: "Type Of Degree Requirement", label: "Requirement Source", meaning: "Whether the degree is required by law (legalRequirement) or only by the job description (jobDescriptionRequirement). Only a legal requirement is one the state cannot simply drop.", values: "legalRequirement, jobDescriptionRequirement, other" },
      { key: "mandatoryDegreeRequirementStatus", header: "Mandatory Degree Requirement Status", label: "Mandatory Status", meaning: "Whether the law makes the degree mandatory or allows other paths to the job.", values: "isMandatory, hasAlternativePathsToJob, other" },
      { key: "reasoning", header: "Reasoning", label: "Reasoning", meaning: "Why the legal source was judged this way." },
      { key: "sourceUrl", header: "Source Url", label: "Source URL", meaning: "Link to the legal source." },
      { key: "titleCodeLegal", header: "Title Code", label: "Legal Title Code", meaning: "The job's title code, repeated on each legal-finding row." },
    ],
  },
];

const BY_KEY: Record<string, GlossaryField> = {};
for (const g of GLOSSARY_GROUPS) for (const f of g.fields) BY_KEY[f.key] = f;

/** Plain-language meaning of a column, for tooltips. */
export function fieldMeaning(key: string): string | undefined {
  const f = BY_KEY[key];
  if (!f) return undefined;
  return f.values ? `${f.meaning} Values: ${f.values}.` : f.meaning;
}

export function hasField(key: string): boolean {
  return key in BY_KEY;
}

/** Anchor id of a key term in the Glossary view. */
export function termAnchor(term: string): string {
  return "term-" + term.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function termMeaning(term: string): string | undefined {
  return GLOSSARY_TERMS.find((t) => t.term === term)?.meaning;
}

/** The key term that explains each analysis section (by section title). */
export const SECTION_TERMS: Record<string, string> = {
  "Dataset": "Error rows",
  "Mandatory Degree Requirements": "Mandatory (absolutely required) degree",
  "College Degree Jobs": "Maximum degree requirement",
  "Licensed Jobs": "Occupational license",
  "Hidden Degree Barriers": "Hidden degree barrier",
  "Misleading Language": "Alternative qualifications / substitution",
  "License + Explicit Degree (Crosswalk)": "Legal requirement vs job description requirement",
  "Total Degree-Required Jobs": "Hidden degree barrier",
  "The Gap": "Legal requirement vs job description requirement",
  "License Crosswalk": "Legal requirement vs job description requirement",
  "Exact Matches": "Exact and partial match",
  "Partial Matches": "Exact and partial match",
  "Bottom Line": "Legal requirement vs job description requirement",
  "Total Legally Mandated": "Reconciliation",
};
