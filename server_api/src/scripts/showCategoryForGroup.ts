import type { Database } from "../models/types.js";
import { type Args, positiveInt, runReport } from "./command.js";

export async function showCategoryForGroup(db: Database, [id]: Args) {
  const rows = await db.Category.findAll({
    attributes: ["id", "name"],
    where: { group_id: positiveInt(id, "group ID") },
    order: [["id", "asc"]],
  });
  return Object.fromEntries(
    rows.map((row) => [row.name.toLowerCase(), row.id]),
  );
}
if (import.meta.main) await runReport(showCategoryForGroup);
