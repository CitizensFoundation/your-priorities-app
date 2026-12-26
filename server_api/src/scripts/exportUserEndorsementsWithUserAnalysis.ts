import type { Database } from "../models/types.js";
import { type Args, positiveInt, CommandError, runCommand } from "./command.js";
import { Op } from "sequelize";
import {
  registrationAnswers,
  registrationColumns,
} from "../services/engine/reports/registration.js";
import { createdOrder, saveCsv } from "./reports/csv.js";
export async function exportUserEndorsementsWithUserAnalysis(
  db: Database,
  [value, file]: Args,
) {
  const id = positiveInt(value, "group ID");
  const group = await db.Group.findByPk(id, { attributes: ["configuration"] });
  if (!group) throw new CommandError("Group not found");
  const columns = registrationColumns(
    group.configuration?.registrationQuestionsJson,
  );
  const votes = await db.Endorsement.findAll({
    attributes: ["value", "user_id", "ip_address", "user_agent"],
    where: { value: { [Op.ne]: 0 } },
    order: createdOrder,
    include: [
      { model: db.User, required: true, attributes: ["private_profile_data"] },
      {
        model: db.Post,
        required: true,
        attributes: ["id", "name"],
        where: { group_id: id },
        include: [
          { model: db.Category, attributes: ["id", "name"], required: false },
        ],
      },
    ],
  });
  const header = [
    "Post Id",
    "Post Name",
    "Value",
    "Category Id",
    "Category Name",
    "User Id",
    ...columns.map((c) => c.header),
    "IP Address",
    "User Agent",
  ];
  const rows = votes
    .filter((row) =>
      Array.isArray(row.User?.private_profile_data?.registration_answers),
    )
    .map((row) => {
      const answers = registrationAnswers(columns, row.User);
      const post = row.Post;
      return [
        post?.id,
        post?.name,
        row.value,
        post?.Category?.id,
        post?.Category?.name,
        row.user_id,
        ...columns.map((c) => answers[c.key]),
        row.ip_address,
        row.user_agent,
      ];
    });
  return saveCsv(file, header, rows, "Post endorsements for Group Id: " + id);
}
if (import.meta.main) await runCommand(exportUserEndorsementsWithUserAnalysis);
