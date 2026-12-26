import type { Database } from "../models/types.js";
import { type Args, positiveInt, runCommand } from "./command.js";
import { createdOrder, saveCsv } from "./reports/csv.js";
export async function simpleExportForGroupsForCommunity(
  db: Database,
  [value, file]: Args,
) {
  const id = positiveInt(value, "community ID");
  const rows = await db.Group.findAll({
    attributes: ["id", "user_id", "name", "objectives"],
    order: createdOrder,
    include: [
      { model: db.Community, attributes: [], required: true, where: { id } },
    ],
  });
  return saveCsv(
    file,
    ["group id", "author id", "title", "text"],
    rows.map((group) => [
      group.id,
      group.user_id,
      group.name,
      group.objectives,
    ]),
  );
}
if (import.meta.main) await runCommand(simpleExportForGroupsForCommunity);
