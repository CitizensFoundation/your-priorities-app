import type { User } from "../../../models/instances.js";
import { answerAt, reportQuestions } from "./questions.js";

function answerValue(value: unknown): string | boolean | number {
  if (
    typeof value === "string" ||
    typeof value === "boolean" ||
    typeof value === "number"
  )
    return value;
  if (Array.isArray(value)) return value.map(answerValue).join(", ");
  return "";
}

export function registrationColumns(
  questions?: YpStructuredQuestionData[] | null,
) {
  if (!Array.isArray(questions)) return [];
  return reportQuestions(questions, "text").map(({ position }, index) => ({
    // Display labels are user-defined and may collide with built-in columns.
    key: "registration_" + index,
    header: position.key,
    position,
    width: 30,
    style: { numFmt: "@", alignment: { wrapText: true } },
  }));
}

export function registrationAnswers(
  columns: ReturnType<typeof registrationColumns>,
  user?: Partial<Pick<User, "id" | "private_profile_data">> | null,
) {
  const values = user?.private_profile_data?.registration_answers;
  if (!columns.length || !Array.isArray(values)) return {};
  const byLabel = Map.groupBy(
    values.flatMap((entry) =>
      entry && typeof entry === "object" ? Object.entries(entry) : [],
    ),
    ([label]) => label,
  );
  return Object.fromEntries(
    columns.map(({ position, key }) => [
      key,
      answerValue(answerAt(byLabel, position)?.[1]),
    ]),
  );
}
