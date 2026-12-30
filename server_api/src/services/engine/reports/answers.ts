import type { Group, Post } from "../../../models/instances.js";

type Option = { text: string };
function choiceCode(value: string, options?: Option[]) {
  const option = options?.find((entry) => entry.text?.trim() === value.trim());
  if (
    option &&
    "subCode" in option &&
    (typeof option.subCode === "string" || typeof option.subCode === "number")
  )
    return String(option.subCode);
  return value.trim();
}

function format(
  value: unknown,
  question: YpStructuredQuestionData,
  codes: boolean,
): YpStructuredAnswer["value"] {
  // Stored JSON predates validation. ExcelJS treats objects as cell instructions.
  if (typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return "";
  if (!codes) return value.trim();
  switch (question.type) {
    case "radios":
      return choiceCode(value, question.radioButtons);
    case "dropdown":
      return choiceCode(value, question.dropdownOptions);
    case "checkboxes":
      return value
        .split(",")
        .map((text) => choiceCode(text, question.checkboxes))
        .join(",");
    default:
      return value.trim();
  }
}

export interface AnswerColumn {
  key: string;
  header: string;
  label: string;
  question?: YpStructuredQuestionData;
}

export function answerColumns(
  group: Pick<Group, "configuration">,
): AnswerColumn[] {
  const description = { key: "description", header: "Description", label: "" };
  const { structuredQuestions, structuredQuestionsJson } =
    group.configuration ?? {};
  if (Array.isArray(structuredQuestionsJson)) {
    const columns = structuredQuestionsJson
      .filter((q) => q?.uniqueId && q.type !== "password")
      .map((question, index) => ({
        key: "answer_" + index,
        header: question.uniqueId + "-" + question.text,
        label: question.text,
        question,
      }));
    return [description, ...columns];
  }
  if (typeof structuredQuestions === "string" && structuredQuestions) {
    return structuredQuestions
      .split(",")
      .filter((_, i) => i % 2 === 0)
      .map((label, i) => ({ key: "answer_" + i, header: label, label }));
  }
  return [description];
}

export function answers(
  columns: AnswerColumn[],
  post: Pick<Post, "public_data">,
  description: string,
  useCodes = false,
) {
  const data = post.public_data;
  const values = new Map<string, unknown>();
  if (Array.isArray(data?.structuredAnswersJson))
    for (const answer of data.structuredAnswersJson)
      if (answer?.uniqueId) values.set(answer.uniqueId, answer.value);
  const legacy =
    typeof data?.structuredAnswers === "string" && data.structuredAnswers
      ? data.structuredAnswers.split("%!#x")
      : [];
  return columns.map(({ question, key }, index) => {
    if (key === "description") return description;
    if (question?.uniqueId)
      return format(values.get(question.uniqueId), question, useCodes);
    return legacy[index]?.trim() ?? (index === 0 ? description : "");
  });
}
