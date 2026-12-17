// Per-area editorial copy includes the
// accent + hero headline/standfirst, and per-section plain-language lines.
// Keyed to the production area keys and section titles. Text is a template
// (see fillCopy in stateCopy.ts): numbers come from the live counts and state
// names from the glossary, so the copy fits whichever state is loaded.

import { coverageCount, fillCopy, hasCoverage, type Counts } from "./stateCopy";

export interface AreaMeta {
  accent: "terracotta" | "sage" | "olive";
  label: string;
  headline: string;
  subhead: string;
  /** Key field of this area; when the dataset has no value in it, the hero
   *  says so (emptyHeadline/emptySubhead) instead of reporting zeros. */
  needs: string;
  emptyHeadline: string;
  emptySubhead: string;
}

export const AREA_META: Record<string, AreaMeta> = {
  job_description_analysis: {
    accent: "terracotta",
    label: "Degree",
    headline: "{Share:deg_2/deg_1} assessed jobs in this run require a degree.",
    subhead: "The description requires a college or graduate degree with no alternative path for {n:deg_2} of {n:deg_1} assessed jobs.",
    needs: "isDegreeAbsolutelyRequired",
    emptyHeadline: "College-degree requirements remain undetermined.",
    emptySubhead: "The results for this run contain no yes or no determination for any of the {n:total} accessible job descriptions. The counts below include only confirmed requirements.",
  },
  occupational_license_analysis: {
    accent: "sage",
    label: "License",
    headline: "{Share:lic_2/total} assessed jobs in this run require an occupational license.",
    subhead: "The license comparison remains inconclusive.",
    needs: "isLicenseRequired",
    emptyHeadline: "No confirmed occupational license assessments yet.",
    emptySubhead: "The current results contain no confirmed license decisions for the {n:total} accessible jobs. Degree requirements confirmed in job descriptions still count toward the total.",
  },
  legal_research_analysis: {
    accent: "olive",
    label: "Legal",
    headline: "Among jobs in this run with verified legal findings and no occupational license requirement, the review found an undergraduate degree mandate for {jobs:legal_sum_nolic}.",
    subhead: "The job descriptions in this run specify an undergraduate degree requirement for {jobs:legal_jd}. The legal count includes exact and partial title matches. Check partial matches before drawing conclusions.",
    needs: "verifiedLegalFinding",
    emptyHeadline: "No legal findings recorded for this run yet.",
    emptySubhead: "Research may still be pending or the available evidence may be inconclusive.",
  },
};

// Fields each section's findings rest on, keyed by section title. Sections not
// listed rest on their area's key field (AREA_META.needs). Without them the
// plain line and subtitle, which state findings, are left out.
export const SECTION_NEEDS: Record<string, string[]> = {
  "The Gap": ["jobTitleLegal"],
  "Bottom Line": ["verifiedLegalNoLicense"],
  "Hidden Degree Barriers": ["resolvedHiddenComparison"],
  "Misleading Language": ["resolvedHiddenComparison"],
  "License + Explicit Degree (Crosswalk)": ["resolvedMandatoryComparison"],
  "Total Degree-Required Jobs": ["resolvedHiddenComparison"],
};

export function sectionCovered(area: string, title: string): boolean {
  const needs = SECTION_NEEDS[title] ?? [AREA_META[area]?.needs].filter(Boolean);
  return needs.every(hasCoverage);
}

// Plain-language section line, keyed by the section title used in SectionAnalysis.
export const SECTION_PLAIN: Record<string, string> = {
  // Degree
  "Mandatory Degree Requirements": "Jobs that won't even consider you without a degree.",
  "College Degree Jobs": "The associate's and bachelor's jobs reform can most directly open up.",
  // License
  "Licensed Jobs": "An occupational license is confirmed for {n:lic_2} of {n:total} accessible jobs.",
  "Hidden Degree Barriers": "How often does the license require a degree when the job description allows a non-degree path?",
  "Misleading Language": "Where might an offer to accept experience instead of a degree mislead applicants?",
  "License + Explicit Degree (Crosswalk)": "{n:lic_2a_ii} jobs have a lower licensing prerequisite. License evidence remains unresolved for {n:lic_2a_unresolved}.",
  "Total Degree-Required Jobs": "A degree requirement appears in the description or license evidence for {n:lic_3} of {n:total} jobs.",
  // Legal
  "The Gap": "{n:legal_jd_nostat} of {n:legal_jd} jobs requiring undergraduate degrees have no recorded legal findings.",
  "License Crosswalk": "Cross-checking licensing research against the general legal search.",
  "Exact Matches": "The strongest legal evidence: the title appears word-for-word in a degree-mandating law.",
  "Partial Matches": "The title is similar to one in a degree-mandating law — needs human review.",
  "Bottom Line": "{n:legal_sum_nolic} jobs have a reviewed undergraduate mandate outside licensing, including partial title matches.",
  "Total Legally Mandated": "Jobs in this run with a degree mandate established by licensing or legal research.",
};

/** Hero headline + standfirst for an area, filled from live counts. Null
 *  while the counts are loading. */
export function areaHero(area: string, counts: Counts | null, noMandatoryDegreeIdentified = false): { headline: string; subhead: string } | null {
  const meta = AREA_META[area];
  if (!meta || !counts) return null;
  if (area === "job_description_analysis" && noMandatoryDegreeIdentified && counts.total > 0) {
    const descriptions = counts.total === 1 ? "the uploaded description" : `the ${counts.total.toLocaleString()} uploaded descriptions`;
    return {
      headline: `No mandatory college degree was identified in ${descriptions}.`,
      subhead: "The description review left the degree requirement open. Occupational Licenses and Legal Research show evidence from other sources.",
    };
  }
  const assessed = coverageCount(meta.needs);
  if (area === "legal_research_analysis" && hasCoverage("jobTitleLegal")) {
    if (assessed === 0)
      return {
        headline: "Legal research remains inconclusive.",
        subhead: "None of the recorded legal findings in this run have been verified.",
      };
    const withLicenseDecision = coverageCount("verifiedLegalWithLicenseDecision");
    if (withLicenseDecision === 0)
      return {
        headline: "Occupational license status remains unresolved.",
        subhead: "The jobs with verified legal findings in this run have no confirmed occupational license decision.",
      };
    if (coverageCount("verifiedLegalNoLicense") === 0)
      return {
        headline: withLicenseDecision === assessed
          ? "All jobs with verified legal findings in this run require an occupational license."
          : "Some jobs with verified legal findings still need a license assessment.",
        subhead: fillCopy(meta.subhead, counts) ?? "",
      };
  }
  const degree = area === "job_description_analysis";
  if ((degree || area === "occupational_license_analysis") &&
      assessed != null && assessed > 0 && assessed < counts.total) {
    const required = counts[degree ? "deg_2" : "lic_2"];
    if (required == null) return null;
    const subject = degree ? "a degree" : "an occupational license";
    const unresolved = counts.total - assessed;
    return {
      headline: `Of ${assessed.toLocaleString()} ${assessed === 1 ? "job" : "jobs"} assessed, ${required.toLocaleString()} ${required === 1 ? "requires" : "require"} ${subject}.`,
      subhead: `The requirement remains unresolved for ${unresolved.toLocaleString()} of ${counts.total.toLocaleString()} accessible jobs.`,
    };
  }
  const empty = !hasCoverage(meta.needs);
  const headline = fillCopy(empty ? meta.emptyHeadline : meta.headline, counts);
  if (headline && !empty && area === "occupational_license_analysis") {
    const licensed = counts.lic_2;
    const eligible = counts.lic_2b;
    const resolved = coverageCount("resolvedHiddenComparison") ?? 0;
    const pending = licensed - (coverageCount("licensedWithDegreeDecision") ?? 0);
    let subhead = meta.subhead;
    if (!licensed) subhead = "No assessed jobs in this run have a confirmed occupational license requirement.";
    else if (!eligible && pending === 0)
      subhead = "All licensed jobs in this run already require a degree in the job description.";
    else if (!eligible)
      subhead = "The available job descriptions do not establish a non-degree path for any licensed job.";
    else if (!resolved)
      subhead = "License evidence is inconclusive for all licensed jobs whose descriptions allow a non-degree path.";
    else {
      subhead = `Among licensed jobs with a non-degree path in the description, ${counts.lic_2b_i.toLocaleString()} of ${resolved.toLocaleString()} assessed have a degree prerequisite for the license.`;
      if (resolved < eligible)
        subhead += ` License evidence remains inconclusive for ${(eligible - resolved).toLocaleString()} more.`;
    }
    if (pending > 0)
      subhead += ` The degree requirement in the job description remains undetermined for ${pending.toLocaleString()} licensed ${pending === 1 ? "job" : "jobs"}.`;
    return {headline, subhead};
  }
  const subhead = fillCopy(empty ? meta.emptySubhead : meta.subhead, counts);
  return headline ? { headline, subhead: subhead ?? "" } : null;
}
