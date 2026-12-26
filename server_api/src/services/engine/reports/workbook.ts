import ExcelJS from "exceljs";
import sanitizeFilename from "sanitize-filename";
import moment from "moment";

export function workbook() {
  const book = new ExcelJS.Workbook();
  book.creator = "Your Priorities Report - Automated";
  book.created = new Date();
  return book;
}

export function sanitizeWorksheetName(name: string) {
  return (
    name
      .replace(/[\\/*?:\[\]]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 31)
      .trim()
      .replace(/^'+|'+$/g, "")
      .trim() || "Report"
  );
}

export function sheet(
  book: ExcelJS.Workbook,
  name: string,
  columns: Partial<ExcelJS.Column>[],
) {
  const base = sanitizeWorksheetName(name);
  let title = base;
  for (
    let index = 2;
    book.worksheets.some((s) => s.name.toLowerCase() === title.toLowerCase()) ||
    title.toLowerCase() === "history";
    index++
  ) {
    const suffix = " (" + index + ")";
    title = base.slice(0, 31 - suffix.length) + suffix;
  }
  const worksheet = book.addWorksheet(title);
  worksheet.columns = columns;
  worksheet.getRow(1).font = { bold: true };
  return worksheet;
}

export function reportName(
  prefix: string,
  name: string,
  jobId: number,
  extension: "xlsx" | "docx",
) {
  const safeName = sanitizeFilename(name).replace(/\s/g, "").slice(0, 100);
  return (
    [prefix, safeName, moment().format("DD_MM_YY_HH_mm"), jobId].join("_") +
    "." +
    extension
  );
}

export async function spreadsheet(
  book: ExcelJS.Workbook,
  filename: string,
  folder = "xlsx",
) {
  return { filename, folder, data: Buffer.from(await book.xlsx.writeBuffer()) };
}
