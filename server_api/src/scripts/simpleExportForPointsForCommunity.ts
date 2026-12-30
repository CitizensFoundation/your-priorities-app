import type { Database } from "../models/types.js";
import { type Args, positiveInt, runCommand } from "./command.js";
import { createdOrder, direction, saveCsv, tracking } from "./reports/csv.js";
import { inPost } from "./reports/scope.js";
export async function simpleExportForPointsForCommunity(
  db: Database,
  [value, file]: Args,
) {
  const communityId = positiveInt(value, "community ID");
  const rows = await db.Point.findAll({
    attributes: [
      "id",
      "user_id",
      "post_id",
      "value",
      "content",
      "counter_quality_up",
      "counter_quality_down",
    ],
    order: createdOrder,
    include: [
      { model: db.User, attributes: ["profile_data"], required: false },
      { ...inPost(db, { communityId }), attributes: ["group_id"] },
    ],
  });
  return saveCsv(
    file,
    [
      "group id",
      "post id",
      "point id",
      "point type",
      "author id",
      "text",
      "helpful votes",
      "unhelpful votes",
      "external user id",
      "state",
    ],
    rows.map((row) => [
      row.Post?.group_id,
      row.post_id,
      row.id,
      direction(row.value),
      row.user_id,
      row.content,
      row.counter_quality_up,
      row.counter_quality_down,
      ...tracking(row.User),
    ]),
  );
}
if (import.meta.main) await runCommand(simpleExportForPointsForCommunity);
