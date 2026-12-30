import { readFile } from "node:fs/promises";
import { parse } from "csv-parse/sync";
import { argument, CommandError } from "./command.js";

export async function inputText(value: string | undefined) {
  const source = argument(value, "input file or URL");
  if (!/^https?:\/\//i.test(source)) return readFile(source, "utf8");
  const response = await fetch(source, { signal: AbortSignal.timeout(60000) });
  if (!response.ok)
    throw new CommandError("Could not read input, HTTP " + response.status);
  return response.text();
}

// Keep the old column order. Validate the whole document before changing
// anything, including rows that the legacy line splitter silently skipped.
export async function inputRows(
  source: string | undefined,
  width: number | readonly number[],
  header: boolean | "optionalId" = true,
) {
  const text = await inputText(source);
  const widths = typeof width === "number" ? [width] : width;
  let rows: string[][];
  try {
    rows = parse(text, {
      bom: true,
      skip_empty_lines: true,
      trim: true,
      relax_column_count: widths.length > 1,
    });
  } catch {
    throw new CommandError("Malformed CSV input");
  }
  if (rows.some((row) => !widths.includes(row.length)))
    throw new CommandError("Expected " + widths.join(" or ") + " CSV columns");
  if (
    header === true ||
    (header === "optionalId" &&
      rows.length &&
      !/^\d+$/.test(rows[0][0]) &&
      /id/i.test(rows[0][0]))
  )
    rows.shift();
  if (!rows.length) throw new CommandError("No input rows");
  return rows;
}
export function linkTo(
  base: string | undefined,
  kind: "community" | "group" | "post",
  id: number,
) {
  return (base ? base.replace(/\/+$/, "") : "") + "/" + kind + "/" + id;
}
