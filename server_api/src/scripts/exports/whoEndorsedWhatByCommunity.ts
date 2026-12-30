import type { Database } from "../../models/types.js";
import { type Args, positiveInt, runText } from "../command.js";
import { Op } from "sequelize";
import { csv, createdOrder } from "../reports/csv.js";
import { inGroup } from "../reports/scope.js";
export async function whoEndorsedWhatByCommunity(db: Database, [value]: Args) {
  const communityId = positiveInt(value, "community ID");
  const rows = await db.Endorsement.findAll({
    attributes: ["value"],
    where: { value: { [Op.ne]: 0 } },
    order: createdOrder,
    include: [
      { model: db.User, attributes: ["email", "name"], required: false },
      {
        model: db.Post,
        required: true,
        attributes: ["id", "name"],
        include: [{ ...inGroup(db, { communityId }), attributes: ["name"] }],
      },
    ],
  });
  return csv(
    ["Up / Down", "Email", "Name", "Post Id", "Post name", "Group name"],
    rows.map((row) => [
      row.value,
      row.User?.email,
      row.User?.name,
      row.Post?.id,
      row.Post?.name,
      row.Post?.Group?.name,
    ]),
  );
}
if (import.meta.main) await runText(whoEndorsedWhatByCommunity);
