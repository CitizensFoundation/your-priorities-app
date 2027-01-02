// Display rows have no submitted value, even when they carry a question ID.
const displayOnly = new Set([
  "segment",
  "textdescription",
  "textheader",
  "html",
  "seperator",
]);

function isPassword(type?: string) {
  return typeof type === "string" && type.toLowerCase() === "password";
}

// The client embeds a specified detail in the same answer as the choices.
// Keep the entire answer out of the report if any detail can be a password.
function hasPasswordField(question: YpStructuredQuestionData) {
  return (
    isPassword(question.type) ||
    isPassword(question.subType) ||
    [question.checkboxes, question.radioButtons].some(
      (options) =>
        Array.isArray(options) &&
        options.some(
          (option) => option?.isSpecify && isPassword(option.subType),
        ),
    )
  );
}

export interface AnswerPosition {
  key: string;
  questionIndex: number;
  occurrence: number;
  expectedCount?: number;
}

// Keep the zero-based form index before filtering headings or passwords.
// Older surveys and label-based registration answers only have form order.
export function reportQuestions(
  questions: YpStructuredQuestionData[],
  by: "uniqueId" | "text",
) {
  const counts = new Map<string, number>();
  const sensitive = new Set<string>();
  const fields: {
    question: YpStructuredQuestionData;
    position: AnswerPosition;
  }[] = [];
  for (const [questionIndex, question] of questions.entries()) {
    const key = question?.[by];
    if (
      !key ||
      (typeof question.type === "string" &&
        displayOnly.has(question.type.toLowerCase()))
    )
      continue;
    const occurrence = counts.get(key) ?? 0;
    counts.set(key, occurrence + 1);
    if (hasPasswordField(question)) sensitive.add(key);
    else
      fields.push({ question, position: { key, questionIndex, occurrence } });
  }
  // Optional or skipped fields may be absent from stored answers. If the
  // count differs, no occurrence sharing a password key is safe to infer.
  for (const { position } of fields)
    if (sensitive.has(position.key))
      position.expectedCount = counts.get(position.key);
  return fields;
}

export function answerAt<T>(
  values: ReadonlyMap<string, T[]>,
  { key, occurrence, expectedCount }: AnswerPosition,
) {
  const matches = values.get(key);
  if (expectedCount !== undefined && matches?.length !== expectedCount) return;
  return matches?.[occurrence];
}

export function surveyAnswerLookup(answers: YpStructuredAnswer[]) {
  const byId = Map.groupBy(answers, (answer) => answer?.uniqueId);
  const indexed = new Map<
    string,
    Map<number | undefined, YpStructuredAnswer[]>
  >();
  for (const [id, entries] of byId) {
    if (entries.some((answer) => answer?.questionIndex !== undefined))
      indexed.set(
        id,
        Map.groupBy(entries, (answer) => answer?.questionIndex),
      );
  }
  return (position: AnswerPosition) => {
    const positions = indexed.get(position.key);
    if (!positions) return answerAt(byId, position);
    // Once an ID carries indexes, never fill a gap by guessing. Duplicate
    // positions, mismatched IDs and unindexed values cannot identify a field.
    const matches = positions.get(position.questionIndex);
    return matches?.length === 1 ? matches[0] : undefined;
  };
}
