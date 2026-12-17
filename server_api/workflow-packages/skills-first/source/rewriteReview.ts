import { record } from "./sdk.js";

export const requiredChecks = [
  "dutyPreservation",
  "legalRequirements",
  "inclusiveLanguage",
  "readability",
  "factualAccuracy",
];

/** Use the same acceptance criteria for a new draft and a restored result. */
export function passedRewriteReview(value: unknown): boolean {
  const review = record(value);
  if (review.allChecksPassed !== true || !Array.isArray(review.checks))
    return false;
  const checks = review.checks.map(record);
  return (
    checks.every((check) => check.passed === true) &&
    requiredChecks.every((name) => checks.some((check) => check.name === name))
  );
}
