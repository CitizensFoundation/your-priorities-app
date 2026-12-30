import { Op } from "sequelize";
import type { Database } from "../models/types.js";
import { type Args, CommandError, positiveInt, runCommand } from "./command.js";

export async function deleteOldAppActivities(
  db: Database,
  [first, last]: Args,
) {
  const from = positiveInt(first, "start ID");
  const to = positiveInt(last, "end ID");
  if (from > to) throw new CommandError("Start ID exceeds end ID");
  let count = 0;
  for (let start = from; start <= to; start += 200) {
    count += await db.AcActivity.destroy({
      where: {
        type: "activity.fromApp",
        id: { [Op.between]: [start, Math.min(start + 199, to)] },
      },
    });
  }
  return count;
}
if (import.meta.main) await runCommand(deleteOldAppActivities);
