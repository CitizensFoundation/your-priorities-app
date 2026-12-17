import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { z } from "zod";

export const analysisNames = [
  "degrees",
  "evidence",
  "mandatory",
  "licenses",
  "barriers",
  "consistency",
  "readingLevel",
];
export const allAnalysisNames = [...analysisNames, "desirable"];

/** Inspect the original records before a modern formatter adds the Q2a column.
 * A blank field still identifies a current run, even if the task was skipped. */
export function predatesQ2a(records: Record<string, unknown>[]) {
  return (
    records.length > 0 &&
    records.every((row) => {
      const degree = row.degreeAnalysis as
        YpSkillsFirstJobDescription["degreeAnalysis"] | undefined;
      const analysis = row.analysis as
        | { desirable?: unknown; rejectedAnalysis?: { task?: string } }
        | undefined;
      return (
        !Object.hasOwn(
          degree?.degreeRequirementStatus ?? {},
          "isDegreeDesirable",
        ) &&
        !Object.hasOwn(analysis ?? {}, "desirable") &&
        analysis?.rejectedAnalysis?.task !== "desirable"
      );
    })
  );
}

// Check the five named results independently of the package's export code.
const rewriteReview = z.object({
  allChecksPassed: z.literal(true),
  checks: z.array(z.object({ name: z.string(), passed: z.literal(true) })),
});
export function hasAcceptedRewrite(job: Record<string, unknown>) {
  if (
    typeof job.rewrittenText !== "string" ||
    !job.rewrittenText.trim() ||
    !Array.isArray(job.errors) ||
    job.errors.length
  ) return false;
  const review = rewriteReview.safeParse(
    (job.analysis as Record<string, unknown> | undefined)?.rewriteValidation,
  );
  return review.success && [
    "dutyPreservation",
    "legalRequirements",
    "inclusiveLanguage",
    "readability",
    "factualAccuracy",
  ].every((name) => review.data.checks.some((check) => check.name === name));
}
export interface ManualJob {
  id: string;
  name: string;
  text: string;
}
export function exportedJobs(value: unknown): unknown[] {
  const rows = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? (value as { jobDescriptions?: unknown }).jobDescriptions
      : undefined;
  assert.ok(
    Array.isArray(rows),
    "Expected a Skills First memory export or result array",
  );
  return rows;
}

/** Structural acceptance, not a claim that a model's employment advice is correct. */
export function verifySkillsFirstOutput(input: ManualJob[], output: unknown) {
  output = exportedJobs(output);
  const rows = z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        originalText: z.string(),
        errors: z.array(z.string()),
        status: z.enum(["complete", "unknown"]),
        rewrittenText: z.string().optional(),
        analysis: z.record(z.string(), z.unknown()),
      }),
    )
    .parse(output);
  assert.equal(
    rows.length,
    input.length,
    "Every single-level input must have one result",
  );
  assert.equal(
    new Set(rows.map((row) => row.id)).size,
    input.length,
    "Result IDs must be unique",
  );
  for (const original of input) {
    const row = rows.find((candidate) => candidate.id === original.id);
    assert.ok(row, `Missing job ${original.id}`);
    assert.equal(row.name, original.name);
    assert.equal(row.originalText, original.text, "Original text changed");
    assert.deepEqual(row.errors, [], `Processing failed for ${original.id}`);
    assert.ok(["complete", "unknown"].includes(row.status));
    assert.equal(typeof row.rewrittenText, "string");
    assert.ok(
      row.rewrittenText?.trim(),
      `Missing proposed rewrite for ${original.id}`,
    );
    for (const name of allAnalysisNames) {
      assert.ok(
        row.analysis[name],
        `Missing ${name} analysis for ${original.id}`,
      );
      const analysis = z
        .object({
          status: z.enum(["known", "unknown"]),
          evidence: z.array(z.string()),
        })
        .parse(row.analysis[name]);
      for (const quote of analysis.evidence)
        assert.ok(
          typeof quote === "string" &&
            quote.trim() &&
            original.text.includes(quote),
          "Analysis contains an unsupported quotation",
        );
    }
  }
  return {
    records: rows.length,
    unknown: rows.filter((row) => row.status === "unknown").length,
  };
}

export function verifyDownload(
  asset: Pick<YpWorkflowAsset, "checksum" | "bytes">,
  data: Buffer,
) {
  assert.equal(
    data.length,
    asset.bytes,
    "Download size differs from stored metadata",
  );
  assert.equal(
    createHash("sha256").update(data).digest("hex"),
    asset.checksum,
    "Downloaded bytes differ from the stored artifact",
  );
}
