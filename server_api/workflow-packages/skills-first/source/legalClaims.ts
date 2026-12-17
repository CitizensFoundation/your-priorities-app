import { createHash } from "node:crypto";
import { record, type Json } from "./sdk.js";
import type { SkillsFirstLegalResearch } from "./memoryTypes.js";

// Keep the standalone package and the host's reviewedFinding projection in
// agreement. Synthesis-local IDs, scores and model annotations are incidental.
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
] as const satisfies readonly (keyof SkillsFirstLegalResearch)[];

// Child records can remember which claims need review without inheriting any
// of the parent's qualifications, legal conclusions or quotations.
export function legalClaimKey(value: unknown): string {
  const row = record(value);
  return createHash("sha256")
    .update(JSON.stringify(legalClaimFields.map((key) => row[key] ?? null)))
    .digest("hex");
}

export function pendingClaimKeys(analysis: Record<string, unknown>) {
  const keys = record(analysis.importedLegalReview).claimKeys;
  return new Set(
    Array.isArray(keys)
      ? keys.filter(
          (v): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v),
        )
      : [],
  );
}

export function setPendingClaims(
  analysis: Record<string, Json>,
  keys: Set<string>,
) {
  if (keys.size)
    analysis.importedLegalReview = { status: "unknown", claimKeys: [...keys] };
  else delete analysis.importedLegalReview;
}
