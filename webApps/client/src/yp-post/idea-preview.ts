import { textFromFormattedContent } from "../common/sanitizeContent.js";
import { YpSurveyHelpers } from "../yp-survey/YpSurveyHelpers.js";

export function structuredAnswerPreview(question: YpStructuredQuestionData, text: string) {
  const label = textFromFormattedContent(question.text);
  const value = question.richTextAllowed ? textFromFormattedContent(text) : text;
  return value ? [label, value].filter(Boolean).join(": ") : "";
}

export function pendingIdeaSummary(
  body: string,
  questions: YpStructuredQuestionData[] | undefined,
  translate: (key: string) => string,
  saved?: string
) {
  const fields = new URLSearchParams(body);
  const title = fields.get("name");
  const description = fields.get("description");
  // Older drafts have only the title and description. Keep any fuller
  // preview captured by the editor, even when the group is no longer loaded.
  if (saved && saved !== [title, description].filter(Boolean).join(" · ")) return saved;

  const parts = [title];
  const encoded = fields.get("structuredAnswersJson");
  if (!encoded) {
    parts.push(description);
  } else if (questions?.length) {
    // Only the question definitions can identify visible, non-password
    // answers. Never fall back to showing raw JSON or other form fields.
    const visible = new Map(questions.filter(question => question?.uniqueId && !question.hiddenToUser &&
      YpSurveyHelpers.isAnswerQuestion(question) && !YpSurveyHelpers.hasPasswordField(question))
      .map(question => [question.uniqueId, question]));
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
