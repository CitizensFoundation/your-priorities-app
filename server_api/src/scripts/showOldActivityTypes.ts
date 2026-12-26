import type { Database } from "../models/types.js";
import { runReport } from "./command.js";

export async function showOldActivityTypes(db: Database) {
  const rows = await db.AcActivity.findAll({
    attributes: ["type"],
    group: ["type"],
    order: [["type", "asc"]],
  });
  return rows.map((row) => row.type);
}
if (import.meta.main) await runReport(showOldActivityTypes);
