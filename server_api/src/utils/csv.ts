function cell(value: unknown) {
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  if (typeof value !== "string") return "";
  // Quotes preserve newlines and commas. A leading apostrophe prevents a
  // spreadsheet from executing user content as a formula when opening the CSV.
  const prefix = /^[\t\n\r]|^\s*[=+\-@]/.test(value) ? "'" : "";
  return '"' + prefix + value.replaceAll('"', '""') + '"';
}
export function csvRow(fields: unknown[]) {
  return fields.map(cell).join(",") + "\n";
}
