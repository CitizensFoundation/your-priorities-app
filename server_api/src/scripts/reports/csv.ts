import { writeFile } from "node:fs/promises";
import type { User } from "../../models/instances.js";
import { csvRow } from "../../utils/csv.js";
import { argument } from "../command.js";

export const createdOrder = [
  ["created_at", "asc"],
  ["id", "asc"],
] as const;
export function csv(header: string[], rows: unknown[][], heading?: string) {
  return (
    (heading ? csvRow([heading]) : "") +
    csvRow(header) +
    rows.map(csvRow).join("")
  );
}
export async function saveCsv(
  file: string | undefined,
  header: string[],
  rows: unknown[][],
  heading?: string,
) {
  await writeFile(argument(file, "output file"), csv(header, rows, heading), {
    mode: 0o600,
  });
  return rows.length;
}
export function direction(value: number) {
  return value > 0 ? "for" : value < 0 ? "against" : "comment/news";
}
export function tracking(user?: Pick<User, "profile_data"> | null) {
  const data = user?.profile_data?.trackingParameters;
  if (!data || typeof data !== "object") return [null, null];
  return ["externalUserId", "state"].map(
    (field) => Reflect.get(data, field) as unknown,
  );
}
