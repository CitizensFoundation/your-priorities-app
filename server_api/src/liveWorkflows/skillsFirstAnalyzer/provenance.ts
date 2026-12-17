type Row = Record<string, unknown>;
const object = (v: unknown): Row =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {};
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.map(object) : []);
const empty = (v: unknown) => Array.isArray(v) && v.length === 0;

// Evidence IDs are local to one synthesis. Compare the actual claim and the
// untouched passage, including the qualifications that define each cohort.
export const legalClaimFields = [
  "jobTitle",
  "statedDegreeRequirement",
  "degreeRequirementType",
  "typeOfOfficialDocument",
  "matchTypeForJobTitle",
  "typeOfDegreeRequirement",
  "mandatoryDegreeRequirementStatus",
  "reasoning",
  "sourceUrl",
  "evidenceQuote",
] as const;

/** The finding, citation, extraction and approved review must belong to
 * the same research result on this exact source row. Older saved runs also
 * pass through this check, regardless of their imported status field. */
export function reviewedFinding(job: unknown, finding: unknown): boolean {
  const record = object(job);
  const claim = object(finding);
  const { sourceUrl, evidenceQuote } = claim;
  if (
    claim.status !== "known" ||
    typeof sourceUrl !== "string" ||
    !/^https?:\/\//i.test(sourceUrl) ||
    typeof evidenceQuote !== "string" ||
    !evidenceQuote.trim()
  )
    return false;
  const cites = (c: Row) => c.url === sourceUrl && c.quote === evidenceQuote;
  if (!rows(record.citations).some(cites)) return false;
  const research = object(object(record.analysis).research);
  let approved = false;
  for (const value of Object.values(research)) {
    const stage = object(value);
    // Historical stages could emit the same claim under different evidence
    // IDs. Every review of that claim must agree, regardless of stage order.
    const matches = rows(stage.educationRequirementResearchResults).filter(
      (row) =>
        legalClaimFields.every((key) => (row[key] ?? null) === (claim[key] ?? null)),
    );
    if (!matches.length) continue;
    const review = object(stage.review);
    if (
      matches.some(
        (row) => row.status !== undefined && row.status !== "known",
      ) ||
      stage.status !== "known" ||
      !empty(stage.conflicts) ||
      !empty(stage.gaps) ||
      review.performed === false ||
      review.supported !== true ||
      review.jurisdictionCorrect !== true ||
      review.conflictsResolved !== true ||
      !empty(review.issues) ||
      !rows(stage.citations).some(cites)
    )
      return false;
    const supported = rows(stage.sources).some((source) => {
      const extraction = object(source.extraction);
      return (
        source.url === sourceUrl &&
        // Legacy connector results have only the host request ID. A supplied
        // URL, text and date alone cannot establish retrieval.
        [source.retrievalKey, source.sourceRequestId].some(
          (key) => typeof key === "string" && key.trim().length > 0,
        ) &&
        source.jurisdictionMatches === true &&
        typeof source.authority === "string" &&
        ["statute", "regulator", "official-guidance"].includes(
          source.authority,
        ) &&
        source.truncated === false &&
        extraction.status === "known" &&
        empty(extraction.gaps) &&
        rows(extraction.requirements).some(
          (r) => Array.isArray(r.quotes) && r.quotes.includes(evidenceQuote),
        )
      );
    });
    if (!supported) return false;
    approved = true;
  }
  return approved;
}
