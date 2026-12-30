import type { Database } from "../models/types.js";
import { type Args, positiveInt, runReport } from "./command.js";

export async function showPostsMissingCategoryForGroup(
  db: Database,
  [id]: Args,
) {
  const rows = await db.Post.findAll({
    attributes: ["id"],
    where: { group_id: positiveInt(id, "group ID"), category_id: null },
    order: [["id", "asc"]],
  });
  return rows.map((row) => row.id);
}
if (import.meta.main) await runReport(showPostsMissingCategoryForGroup);
