import type { Database } from "../models/types.js";
import { type Args, positiveInt, runCommand } from "./command.js";
import { createdOrder, direction, saveCsv, tracking } from "./reports/csv.js";
import { inPost } from "./reports/scope.js";
export async function exportEndorsementsForCommunity(
  db: Database,
  [value, file]: Args,
) {
  const communityId = positiveInt(value, "community ID");
  const rows = await db.Endorsement.findAll({
    attributes: ["user_id", "post_id", "value"],
    order: createdOrder,
    include: [
      { model: db.User, attributes: ["profile_data"], required: false },
      { ...inPost(db, { communityId }), attributes: ["group_id"] },
    ],
  });
  return saveCsv(
    file,
    [
      "User Id",
      "External User Id",
      "State",
      "Group Id",
      "Post Id",
      "Vote Value",
    ],
    rows.map((row) => [
      row.user_id,
      ...tracking(row.User),
      row.Post?.group_id,
      row.post_id,
      direction(row.value),
    ]),
    "Post endorsements for Community Id: " + communityId,
  );
}
if (import.meta.main) await runCommand(exportEndorsementsForCommunity);
