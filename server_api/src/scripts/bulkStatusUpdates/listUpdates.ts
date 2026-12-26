import type { Database } from "../../models/types.js";
import { runCommand } from "../command.js";

export async function listUpdates(db: Database) {
  const updates = await db.BulkStatusUpdate.findAll({
    attributes: ["id", "name"],
    order: [["id", "asc"]],
  });
  for (const row of updates) console.log(`Update: ${row.id} name: ${row.name}`);
}
if (import.meta.main) await runCommand(listUpdates);
