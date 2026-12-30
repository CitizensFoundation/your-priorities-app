import type { User } from "../../../models/instances.js";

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
  return questions
    .filter(
      (q) =>
        q?.text &&
        !["segment", "textdescription", "password"].includes(
          q.type?.toLowerCase(),
        ),
    )
    .map((q, index) => ({
      // Display labels are user-defined and may collide with built-in columns.
      key: "registration_" + index,
      header: q.text,
      width: 30,
      style: { numFmt: "@", alignment: { wrapText: true } },
    }));
}

export function registrationAnswers(
  columns: ReturnType<typeof registrationColumns>,
  user?: Partial<Pick<User, "id" | "private_profile_data">> | null,
) {
  const values = user?.private_profile_data?.registration_answers;
  if (!Array.isArray(values)) return {};
  return Object.fromEntries(
    columns.map(({ header, key }) => {
      const match = values.find(
        (value) =>
          value && typeof value === "object" && Object.hasOwn(value, header),
      );
      return [key, answerValue(match?.[header])];
    }),
  );
}
