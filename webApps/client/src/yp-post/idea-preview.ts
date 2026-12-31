import { textFromFormattedContent } from "../common/sanitizeContent.js";
import { YpSurveyHelpers } from "../yp-survey/YpSurveyHelpers.js";

// Idea answers carry only an ID. If any question sharing it is private,
// neither the answer order nor the order of the labels can identify its source.
export function visibleIdeaQuestions(questions: YpStructuredQuestionData[]) {
  const visible = new Map<string, YpStructuredQuestionData>();
  const excluded = new Set<string>();
  for (const question of questions) {
    if (!question?.uniqueId) continue;
    if (question.hiddenToUser || YpSurveyHelpers.hasPasswordField(question)) {
      excluded.add(question.uniqueId);
    } else if (YpSurveyHelpers.isAnswerQuestion(question)) {
      visible.set(question.uniqueId, question);
    }
  }
  for (const id of excluded) visible.delete(id);
  return visible;
}

export function structuredAnswerPreview(question: YpStructuredQuestionData, text: string) {
  const label = textFromFormattedContent(question.text);
  const value = question.richTextAllowed ? textFromFormattedContent(text) : text;
  return value ? [label, value].filter(Boolean).join(": ") : "";
}

export function pendingIdeaSummary(
  body: string,
  questions: YpStructuredQuestionData[] | undefined,
  translate: (key: string) => string,
  filteredSummary?: string
) {
  const fields = new URLSearchParams(body);
  const title = fields.get("name");
  const description = fields.get("description");
  const parts = [title];
  const encoded = fields.get("structuredAnswersJson");
  if (!encoded) {
    parts.push(description);
  } else if (!questions && filteredSummary) {
    // Only reuse a preview that excluded ambiguous IDs when it was saved.
    return filteredSummary;
  } else if (questions?.length) {
    // Only the question definitions can identify visible, non-password
    // answers. Never fall back to showing raw JSON or other form fields.
    const visible = visibleIdeaQuestions(questions);
    let answers: unknown;
    try {
      answers = JSON.parse(encoded);
    } catch {
      // A malformed stored answer must not prevent review or discard.
    }
    if (Array.isArray(answers)) {
      for (const answer of answers) {
        const question = visible.get(answer?.uniqueId);
        const value = answer?.value;
        if (!question || !["string", "boolean", "number"].includes(typeof value)) continue;
        const text = typeof value === "boolean" ? translate(value ? "yes" : "no") : String(value);
        parts.push(structuredAnswerPreview(question, text));
      }
    }
  }
  const point = fields.get("pointFor");
  if (point) parts.push(translate("pointForShort") + ": " + point);
  return parts.filter(Boolean).join(" · ");
}
