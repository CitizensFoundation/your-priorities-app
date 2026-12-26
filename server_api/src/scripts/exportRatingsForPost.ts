import type { Database } from "../models/types.js";
import { type Args, positiveInt, runText } from "./command.js";
import { csv } from "./reports/csv.js";
export async function exportRatingsForPost(db: Database, [value]: Args) {
  const rows = await db.Rating.findAll({
    where: { post_id: positiveInt(value, "post ID") },
    attributes: ["id", "post_id", "value", "type_index"],
    order: [["id", "asc"]],
  });
  return csv(
    ["Id", "PostId", "TypeIndex", "Value"],
    rows.map((row) => [row.id, row.post_id, row.type_index, row.value]),
  );
}
if (import.meta.main) await runText(exportRatingsForPost);
