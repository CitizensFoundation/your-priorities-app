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
  index: number;
  expectedCount?: number;
}

// Survey submissions use IDs and registration answers use labels. Both
// preserve form order within a key, including the fields we cannot export.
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
  for (const question of questions) {
    const key = question?.[by];
    if (
      !key ||
      (typeof question.type === "string" &&
        displayOnly.has(question.type.toLowerCase()))
    )
      continue;
    const index = counts.get(key) ?? 0;
    counts.set(key, index + 1);
    if (hasPasswordField(question)) sensitive.add(key);
    else fields.push({ question, position: { key, index } });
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
  { key, index, expectedCount }: AnswerPosition,
) {
  const matches = values.get(key);
  if (expectedCount !== undefined && matches?.length !== expectedCount) return;
  return matches?.[index];
}
