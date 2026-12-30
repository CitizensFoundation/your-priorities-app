import { Op } from "sequelize";
import type { Database } from "../models/types.js";
import { type Args, positiveInt, runReport } from "./command.js";
import { voterTotals } from "./reports/participation.js";
import { inPost } from "./reports/scope.js";
export async function countUniqueVotersInAGroup(db: Database, [id]: Args) {
  const scope = { groupId: positiveInt(id, "group ID") };
  const entries = await db.Endorsement.findAll({
    attributes: ["user_id"],
    where: { value: { [Op.ne]: 0 } },
    include: [inPost(db, scope)],
  });
  const voters = new Set(
    entries.flatMap((row) => (row.user_id === null ? [] : [row.user_id])),
  );
  return voterTotals(entries.length, voters.size);
}
if (import.meta.main) await runReport(countUniqueVotersInAGroup);
