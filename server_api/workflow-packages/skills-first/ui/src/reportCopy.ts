// Text quoted from a state's published report, keyed by state code. It is
// shown only for that state's dataset, under a "From the report" label, so it
// stays verbatim (report numbers included) rather than following live counts.

/** The prose story behind each analysis number, shown when that number is
 *  selected. NJ: Burnes Center "Report and Recommendations" (REVISED FINAL,
 *  10-22-25). */
const REPORT_NARRATIVE: Record<string, Record<string, string>> = {
  NJ: {
    // ---- Degree analysis ----
    deg_2: "647 job descriptions (19.3%) contained explicit mandatory higher-education degree requirements, ranging from associate's to doctoral degrees.",
    deg_2a: "Of those 647, 229 required specifically an associate's or bachelor's degree — the primary reform target.",
    deg_2b: "The remaining job descriptions among the 647 require a graduate degree (master's or doctoral).",
    deg_2a_i: "Only 5 of these 229 were included in the NJ Civil Service Commission's earlier effort to revise job descriptions under the Governor's Executive Order No. 327.",
    // ---- License analysis ----
    lic_2: "One in four New Jersey job descriptions (769) required an occupational license.",
    lic_2b: "560 of the 769 licensed jobs require an occupational license but do not explicitly require higher education in the description.",
    lic_2b_i: "323 job descriptions imposed degree requirements indirectly: the relevant occupational licensing law included a degree prerequisite, and in many cases the description did not disclose it.",
    lic_2b_i_a: "Of these 323, 246 involve licensing laws that require an associate's or bachelor's degree.",
    lic_2b_i_b: "Another 77 of the 323 involve licensing laws that require a graduate degree (master's or doctoral).",
    lic_2b_i_c: "Policy Synth found that 269 of these descriptions suggest applicants can meet requirements through alternative means such as work experience — when the licensing law actually mandates a degree. This language may mislead applicants without degrees.",
    lic_2b_i_c_1: "Of those 269, 238 require licenses governed by laws requiring an associate's or bachelor's degree.",
    lic_2b_i_c_2: "The other 31 of the 269 require licenses governed by laws requiring a graduate degree.",
    lic_2a: "Of those 769, 209 job descriptions include BOTH an explicit mandatory college degree requirement and an occupational license.",
    lic_2a_i: "175 of those 209 are subject to licensing laws that themselves require a higher-education degree.",
    lic_2a_ii: "As many as 34 of the 209 are not governed by licensing laws that mandate a college degree — so the degree requirement is discretionary.",
    lic_2a_ii_a: "18 of those 34 require only an associate's or bachelor's degree. For these positions, New Jersey has discretion to decide whether a college degree should be required at all.",
    lic_3: "When the 323 hidden license barriers are added to the 647 explicit requirements, the total rises to about 970 — nearly 30% of all New Jersey job descriptions may effectively require a college degree, rather than the 20% suggested by explicit requirements alone.",
    // ---- Legal research ----
    legal_jd: "Among the 229 job descriptions with explicit associate's/bachelor's requirements, AI-assisted legal research searched statutes and regulations to test whether the degree is actually legally mandated.",
    legal_jd_hasrows: "These job descriptions produced at least one legal-research finding — Policy Synth matched them to some statute or regulation result.",
    legal_jd_nostat: "Roughly one-third of the 229 (about 71 jobs) could not be matched to any statute or regulation — so they do not appear to be legally mandated.",
    legal_cross_lic_jd_deg: "209 job descriptions have both an occupational license and an explicit degree requirement.",
    legal_cross_jd_not_lic_deg_prereq: "As many as 34 of these are NOT backed by a licensing law that mandates the degree.",
    legal_cross_jd_not_lic_other_legal: "General legal research found 7 of these 34 job titles were subject to some other legally mandated degree requirement.",
    legal_ex: "Of the 497 job titles for which Policy Synth found any result, only 18 match EXACTLY a job title or occupation in a statute or regulation that explicitly mandates a college degree — the strongest legal evidence.",
    legal_ex_ug: "17 of these 18 were subject to a legal mandate requiring an associate's or bachelor's degree (as opposed to a graduate degree).",
    legal_ex_grad: "The remaining 1 of the 18 involved an exclusively graduate/professional mandate.",
    legal_ex_ug_lic: "Of the exact-match undergraduate jobs, these involve an occupational license.",
    legal_ex_ug_lic_deg_prereq: "For these, the occupational licensing law requires a college-degree prerequisite.",
    legal_ex_ug_lic_no_deg_prereq: "For 4 of these, the license was coded 'high school' but Policy Synth inferred an implicit associate's degree — not explicitly stated, so worth further research.",
    legal_ex_ug_nolic: "8 of the exact-match jobs have no occupational license; some other law imposes the degree. Of these 8, 7 appear to require a bachelor's degree.",
    legal_pa: "Policy Synth found another 133 job titles that PARTIALLY match a statute or regulation mandating a degree — further research is needed to confirm these are the same jobs.",
    legal_pa_ug: "122 of these 133 were subject to legal mandates requiring an associate's or bachelor's degree (as opposed to a graduate degree).",
    legal_pa_grad: "The remaining 11 of the 133 involved exclusively graduate/professional mandates.",
    legal_pa_ug_lic: "92 of the 133 partial matches involve job descriptions that require an occupational license.",
    legal_pa_ug_lic_bg_bach: "67 of these 92 are subject to occupational licensing laws that require a bachelor's degree (none require only an associate's).",
    legal_pa_ug_lic_bg_hs_sc: "13 of these 92 are subject to licensing laws that require only some college or a high-school degree — a disagreement with the undergraduate legal finding.",
    legal_pa_ug_lic_bg_grad: "3 of these 92 are subject to licensing laws that require a graduate degree.",
    legal_pa_ug_lic_bg_other: "The remaining 9 of the 92 either did not require an education level, or allowed work experience or education to substitute for the occupational license.",
    legal_pa_ug_nolic: "38 of the partial matches involve jobs with no occupational license but an educational requirement; some other law imposes the degree. Of these 38, 30 appear to require an associate's or bachelor's degree.",
    legal_sum_nolic: "Beyond licensing, the Burnes Center identified 37 jobs with degree requirements imposed by statutes or regulations unrelated to licensing (7 exact + 30 partial matches). Many degree requirements are discretionary choices, not legal necessities.",
    legal_gap_jd_not_explicit: "These are jobs where the law mandates a degree but the job description does not state it.",
    // These totals describe the report's original population.
    legal_lic_ug_total: "Research found that 292 New Jersey state government jobs are subject to occupational licensing laws with an associate's degree or bachelor's degree prerequisite.",
    legal_total_mandated: "Added to the 37 non-license legal mandates, Policy Synth's analysis suggests there could be as many as 329 New Jersey state government jobs subject to legally mandated college degree requirements.",
    legal_gap_329_minus_229: "229 NJ job descriptions include explicit associate's/bachelor's requirements, revealing a gap: there may be as many as 100 job descriptions that do not explicitly state the existence of a legally mandated college degree requirement.",
    legal_lic_ug_no_jd_deg: "The occupational-licensing research found 246 job descriptions that require occupational licenses for which an associate's or bachelor's degree is a legally mandated prerequisite — but the job descriptions do not include the degree requirement.",
  },
};

export function reportNarrative(state: string, stepId: string): string | undefined {
  return REPORT_NARRATIVE[state]?.[stepId];
}
