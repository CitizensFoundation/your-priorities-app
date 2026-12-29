import { EducationType } from "./educationTypes.js";
import { RecordError, record } from "./sdk.js";

/** Stable sentence/clause IDs bind model selections to untouched uploaded bytes. */
export function documentPassages(source: string) {
  const passages: { id: string; text: string }[] = [];
  for (const match of source.matchAll(/[^.!?;\r\n]+[.!?;]*/gu)) {
    const text = match[0];
    for (let start = 0; start < text.length; ) {
      let end = Math.min(start + 1800, text.length);
      if (end < text.length) {
        const space = text.lastIndexOf(" ", end);
        if (space > start + 600) end = space;
        if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--;
      }
      const value = text.slice(start, end);
      if (value.trim())
        passages.push({ id: "p" + passages.length, text: value });
      start = end;
    }
  }
  return passages;
}

const statements = [
  "required",
  "preferred",
  "alternative",
  "conditional",
  "explicitly_not_required",
  "not_stated",
  "unclear",
];

/** Legacy verbatim responses remain valid; ID responses never supply quote text. */
export function resolveDocumentEvidence(
  response: Record<string, unknown>,
  source: string,
  task: string,
): Record<string, unknown> {
  const result = structuredClone(response);
  const findings = task === "evidence" && Array.isArray(result.findings)
    ? { checks: result.findings }
    : record(result.findings);
  const checks = findings.checks ?? findings.educationRequirements;
  if (task === "evidence") {
    if (Object.hasOwn(findings, "checks") && Object.hasOwn(findings, "educationRequirements"))
      throw new RecordError("Ambiguous education evidence check collections");
    if (Array.isArray(checks))
      for (const item of checks) {
        const check = record(item);
        if (
          Object.hasOwn(check, "supportsClaim") &&
          Object.hasOwn(check, "supportsClaimedRequirementOrPreference") &&
          check.supportsClaim !== check.supportsClaimedRequirementOrPreference
        )
          throw new RecordError("Conflicting education evidence verdicts");
      }
  }
  const hasIds = Object.hasOwn(result, "evidenceIds");
  const passages = hasIds ? documentPassages(source) : [];
  const quote = (id: unknown): string => {
    const passage = passages.find((p) => p.id === id);
    if (!passage)
      throw new RecordError("Unknown document evidence ID: " + String(id));
    return passage.text;
  };
  const quotes = (value: unknown): string[] => {
    if (
      !Array.isArray(value) ||
      value.length > 100 ||
      value.some((id) => typeof id !== "string") ||
      new Set(value).size !== value.length
    )
      throw new RecordError("Invalid document evidence IDs");
    return value.map(quote);
  };
  const bind = (
    target: Record<string, unknown>,
    key: string,
    value: unknown,
  ) => {
    if (
      Object.hasOwn(target, key) &&
      JSON.stringify(target[key]) !== JSON.stringify(value)
    )
      throw new RecordError(
        "Document evidence conflicts with selected source: " + key,
      );
    target[key] = value;
  };
  if (hasIds) bind(result, "evidence", quotes(result.evidenceIds));
  const evidence = Array.isArray(result.evidence) ? result.evidence : [];
  if (task === "degrees") {
    const requirements = Array.isArray(findings.educationRequirements)
      ? findings.educationRequirements.map(record)
      : null;
    if (hasIds && requirements)
      for (const requirement of requirements) {
        bind(requirement, "evidenceQuote", quote(requirement.evidenceId));
        delete requirement.evidenceId;
      }
    // Earlier prompts supplied "None". Both spellings require an explicit,
    // sourced exemption even when the model returned no qualifications.
    const isNone = (value: unknown) => value === "None" || value === EducationType.None;
    const noDegree = isNone(findings.maximumDegreeRequirement);
    if (noDegree || requirements?.some(({ type }) => isNone(type))) {
      if (
        !noDegree ||
        findings.documentStatement !== "explicitly_not_required" ||
        findings.needsCollegeDegree !== false ||
        !evidence.some((text) => typeof text === "string" && text.trim() && source.includes(text)) ||
        !requirements ||
        requirements.some(
          ({ type, evidenceQuote }) =>
            !isNone(type) || typeof evidenceQuote !== "string" || !evidence.includes(evidenceQuote),
        )
      )
        throw new RecordError("Conflicting or unsupported no-degree exemption");
      findings.maximumDegreeRequirement = EducationType.None;
      findings.educationRequirements = [];
    }
  }
  if (!hasIds) return result;
  if (task === "evidence") {
    // A review may mirror the extraction's array name. Its entries are
    // verdicts on existing claims and cannot provide new qualifications.
    if (!Array.isArray(checks))
      throw new RecordError("Missing education evidence checks");
    const verdicts = checks.map((item) => {
      const check = record(item);
      const claim = check.claim ?? check.type;
      const quotationOccursExactly = check.quotationOccursExactly;
      const supportsClaim = Object.hasOwn(check, "supportsClaim")
        ? check.supportsClaim
        : check.supportsClaimedRequirementOrPreference;
      if (
        typeof claim !== "string" || !claim.trim() ||
        (quotationOccursExactly !== null && typeof quotationOccursExactly !== "boolean") ||
        (supportsClaim !== null && typeof supportsClaim !== "boolean")
      )
        throw new RecordError("Invalid education evidence check");
      if (Object.hasOwn(check, "evidenceId"))
        bind(check, "evidenceQuote", quote(check.evidenceId));
      const hasQuote = Object.hasOwn(check, "evidenceQuote");
      if (hasQuote && !evidence.includes(check.evidenceQuote))
        throw new RecordError("Review quotation conflicts with selected source");
      // Derived facts, such as the number of levels, may have no quote of
      // their own. A quoted claim or a mirrored qualification must match.
      const requiresQuote = hasQuote || Object.hasOwn(check, "type");
      if (
        result.status === "known" &&
        (supportsClaim !== true || quotationOccursExactly === false ||
          (requiresQuote && quotationOccursExactly !== true))
      )
        result.status = "unknown";
      return { claim, quotationOccursExactly, supportsClaim };
    });
    if (
      result.status === "known" &&
      (!evidence.length || !verdicts.some((check) => check.quotationOccursExactly === true))
    )
      result.status = "unknown";
    findings.checks = verdicts;
    delete findings.educationRequirements;
  }
  if (task === "mandatory")
    bind(
      findings,
      "degreePreferenceQuote",
      findings.degreePreferenceEvidenceId === null
        ? null
        : quote(findings.degreePreferenceEvidenceId),
    );
  if (task === "readingLevel")
    bind(
      findings,
      "difficultPassages",
      findings.difficultPassageIds === null
        ? null
        : quotes(findings.difficultPassageIds),
    );
  delete findings.degreePreferenceEvidenceId;
  delete findings.difficultPassageIds;
  if (Array.isArray(findings.barriers))
    for (const item of findings.barriers) {
      const barrier = record(item);
      bind(barrier, "wording", quote(barrier.evidenceId));
      delete barrier.evidenceId;
    }
  if (task === "degrees" || task === "licenses") {
    if (
      !statements.includes(String(findings.documentStatement)) ||
      typeof findings.documentStatementExplanation !== "string" ||
      !findings.documentStatementExplanation.trim()
    )
      throw new RecordError("Missing or invalid document-only statement");
    if (
      !["not_stated", "unclear"].includes(String(findings.documentStatement)) &&
      !(result.evidence as string[]).length
    )
      throw new RecordError(
        "Stated document requirement needs source evidence",
      );
    if (
      findings.documentStatement === "not_stated" &&
      Array.isArray(findings.educationRequirements) &&
      findings.educationRequirements.length
    )
      throw new RecordError(
        "Document statement conflicts with extracted requirements",
      );
  }
  if (
    task === "consistency" &&
    Object.values(record(findings.validationChecks)).some(
      (value) => !["pass", "fail", "n/a"].includes(String(value)),
    )
  )
    throw new RecordError("New consistency checks must use pass, fail or n/a");
  result.findings = findings;
  return result;
}

export function documentStatement(result: Record<string, unknown>) {
  const findings = record(result.findings);
  return {
    statement: statements.includes(String(findings.documentStatement))
      ? String(findings.documentStatement)
      : "unclear",
    explanation:
      typeof findings.documentStatementExplanation === "string"
        ? findings.documentStatementExplanation
        : "This saved analysis did not separately classify what the supplied description states.",
    evidence: Array.isArray(result.evidence) ? result.evidence : [],
  };
}
