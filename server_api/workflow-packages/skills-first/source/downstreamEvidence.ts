import { promptJob, record, type Job } from "./sdk.js";

/** Rewrites and comparisons need reviewed findings and their exact evidence.
 * The complete extraction and retrieval history stays in the saved job. */
export function downstreamPromptJob(job: Job) {
  const input = promptJob(job);
  if (!job.analysis.research) return input;
  const citations: { url: string; quote: string; retrievedAt?: string }[] = [];
  const index = new Map<string, number>();
  const cite = (url: string, quote: string, retrievedAt?: string) => {
    const key = JSON.stringify([url, quote]);
    const existing = index.get(key);
    if (existing !== undefined) return existing;
    const position = citations.length;
    index.set(key, position);
    citations.push({ url, quote, ...(retrievedAt ? { retrievedAt } : {}) });
    return position;
  };
  const reference = (item: unknown) => {
    const c = record(item);
    return typeof c.url === "string" && typeof c.quote === "string"
      ? { citationIndex: cite(c.url, c.quote) }
      : item;
  };
  for (const c of job.citations) cite(c.url, c.quote, c.retrievedAt);
  const research: Record<string, unknown> = {};
  for (const [stage, value] of Object.entries(record(job.analysis.research))) {
    const {
      researchTrace: _trace,
      sources,
      citations: stageCitations,
      requirements,
      educationRequirementResearchResults,
      ...summary
    } = record(value);
    research[stage] = {
      ...summary,
      citations: Array.isArray(stageCitations)
        ? stageCitations.map(reference)
        : stageCitations,
      // Sources retain authority and coverage. Their extracted claims are already
      // represented in the reviewed findings and the citation table below.
      sources: Array.isArray(sources)
        ? sources.map((source) => {
            const { extraction: _extraction, ...metadata } = record(source);
            return metadata;
          })
        : sources,
      requirements: Array.isArray(requirements)
        ? requirements.map((requirement) => {
            const { citations: evidence, ...claim } = record(requirement);
            if (!Array.isArray(evidence)) return requirement;
            return { ...claim, citations: evidence.map(reference) };
          })
        : requirements,
      educationRequirementResearchResults: Array.isArray(
        educationRequirementResearchResults,
      )
        ? educationRequirementResearchResults.map((item) => {
            const { sourceUrl, evidenceQuote, ...finding } = record(item);
            return typeof sourceUrl === "string" &&
              typeof evidenceQuote === "string"
              ? { ...finding, citationIndex: cite(sourceUrl, evidenceQuote) }
              : item;
          })
        : educationRequirementResearchResults,
    };
  }
  return { ...input, analysis: { ...input.analysis, research }, citations };
}
