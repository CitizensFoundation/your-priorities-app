import type { Database } from "../models/types.js";
import { type Args, positiveInt, runCommand } from "./command.js";
import { createdOrder, saveCsv, tracking } from "./reports/csv.js";
import { inGroup } from "./reports/scope.js";
export async function simpleExportForPostsForCommunity(
  db: Database,
  [value, file]: Args,
) {
  const communityId = positiveInt(value, "community ID");
  const rows = await db.Post.findAll({
    attributes: [
      "id",
      "user_id",
      "group_id",
      "name",
      "description",
      "counter_endorsements_up",
      "counter_endorsements_down",
    ],
    order: createdOrder,
    include: [
      { model: db.User, attributes: ["profile_data"], required: false },
      inGroup(db, { communityId }),
    ],
  });
  return saveCsv(
    file,
    [
      "group id",
      "post id",
      "author id",
      "title",
      "text",
      "up votes",
      "down votes",
      "external user id",
      "state",
    ],
    rows.map((row) => [
      row.group_id,
      row.id,
      row.user_id,
      row.name,
      row.description,
      row.counter_endorsements_up,
      row.counter_endorsements_down,
      ...tracking(row.User),
    ]),
  );
}
if (import.meta.main) await runCommand(simpleExportForPostsForCommunity);
