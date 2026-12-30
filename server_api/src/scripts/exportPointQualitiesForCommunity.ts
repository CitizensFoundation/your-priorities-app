import type { Database } from "../models/types.js";
import { type Args, positiveInt, runCommand } from "./command.js";
import { createdOrder, direction, saveCsv, tracking } from "./reports/csv.js";
import { inPost } from "./reports/scope.js";
export async function exportPointQualitiesForCommunity(
  db: Database,
  [value, file]: Args,
) {
  const communityId = positiveInt(value, "community ID");
  const rows = await db.PointQuality.findAll({
    attributes: ["user_id", "point_id", "value"],
    order: createdOrder,
    include: [
      { model: db.User, attributes: ["profile_data"], required: false },
      {
        model: db.Point,
        required: true,
        attributes: ["post_id"],
        include: [{ ...inPost(db, { communityId }), attributes: ["group_id"] }],
      },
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
      "Point Id",
      "Vote Value",
    ],
    rows.map((row) => [
      row.user_id,
      ...tracking(row.User),
      row.Point?.Post?.group_id,
      row.Point?.post_id,
      row.point_id,
      direction(row.value),
    ]),
    "Point qualities for Community Id: " + communityId,
  );
}
if (import.meta.main) await runCommand(exportPointQualitiesForCommunity);
