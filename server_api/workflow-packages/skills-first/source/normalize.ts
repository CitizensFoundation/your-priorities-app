import { asJson, object, record, type Agent, type Job } from "./sdk.js";
import { canonicalJob, businessFields, projectFindings } from "./memory.js";
import { pendingClaimKeys, setPendingClaims } from "./legalClaims.js";

export const run: Agent = async (context, input) => {
  if (!Array.isArray(input))
    throw new Error("Input must contain normalized document/table records");
  const seen = new Set<string>();
  const output: Job[] = [];
  const fields =
    context.configuration.fields &&
    typeof context.configuration.fields === "object"
      ? object(context.configuration.fields)
      : {};
  for (const [index, value] of input.entries()) {
    const row = object(value);
    const id = String(row.id ?? index + 1);
    if (seen.has(id)) throw new Error(`Duplicate record ID: ${id}`);
    seen.add(id);
    const originalText = String(
      row[String(fields.text ?? "text")] ?? row.description ?? "",
    );
    const text = originalText;
    if (!text.trim()) throw new Error(`Missing description for record ${id}`);
    const imported = Object.fromEntries(
      businessFields.map((key) => [key, row[String(fields[key] ?? key)]]),
    );
    const job = canonicalJob({
      ...row,
      ...imported,
      id,
      name: String(row[String(fields.name ?? "name")] ?? row.title ?? id),
      text,
      originalText:
        typeof row.originalText === "string" ? row.originalText : originalText,
      source: String(row.source ?? row.url ?? "upload"),
      jurisdiction: String(
        row.jurisdiction ??
          context.configuration.jurisdiction ??
          "New Jersey, USA",
      ),
      status: "pending",
      analysis: {},
      citations: [],
      errors: Array.isArray(row.errors)
        ? row.errors.filter((value) => typeof value === "string" && value.trim())
        : [],
    } as Job);
    // A saved draft and its review belong to the previous run. A fresh run
    // can publish the source text or a rewrite it independently validates.
    delete job.rewrittenText;
    // A new run must earn its own Q2a answer, even for imported Skills First
    // memory. Re-exporting saved results bypasses normalization.
    job.degreeAnalysis.degreeRequirementStatus.isDegreeDesirable = null;
    job.degreeAnalysis.degreePreferenceQuote = null;
    // Dropping the task envelopes must never promote a proposed answer to a
    // legacy decision. Keep the qualifications for inspection, with their
    // uncertainty until a new degree extraction replaces it.
    const previous = record(row.analysis);
    setPendingClaims(job.analysis, pendingClaimKeys(previous));
    if (record(previous.licenses).status === "unknown") {
      job.degreeAnalysis.professionalLicenseRequirement.isLicenseRequired = null;
      job.analysis.licenses = { status: "unknown" };
    }
    const mandatory = record(previous.mandatory);
    if (mandatory.status === "unknown") {
      // Only a fresh assessment can restore these decisions. Keep proposals
      // outside task findings so canonical re-export cannot replay them.
      const degree = job.degreeAnalysis;
      if (mandatory.findings || previous.importedMandatoryProposal)
        projectFindings(job, "mandatory", {
          ...degree.degreeRequirementStatus,
          mandatoryStatusExplanations: degree.mandatoryStatusExplanations,
          ...record(mandatory.findings ?? previous.importedMandatoryProposal),
        });
      job.analysis.importedMandatoryProposal = asJson({
        ...degree.degreeRequirementStatus,
        mandatoryStatusExplanations: degree.mandatoryStatusExplanations,
      });
      projectFindings(job, "mandatory", {});
      job.analysis.mandatory = { status: "unknown" };
    }
    if (record(previous.degrees).status === "unknown")
      job.analysis.degrees = { status: "unknown" };
    // Imported claims are still useful to inspect, but this fresh run has
    // discarded the review and citations that would establish their status.
    for (const finding of job.degreeAnalysis.deepResearchResults)
      finding.status = "unknown";
    output.push(job);
  }
  const failedRecords = output.filter((job) => job.errors.length > 0).length;
  await context.progress(output.length, output.length, undefined, failedRecords);
  return asJson(output);
};
