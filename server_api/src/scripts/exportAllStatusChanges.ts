import type { Database } from "../models/types.js";
import { type Args, positiveInt, runText } from "./command.js";

export async function exportAllStatusChanges(db: Database, [value]: Args) {
  const domain_id = positiveInt(value, "domain ID");
  const rows = await db.PostStatusChange.findAll({
    attributes: ["id", "content"],
    include: [
      {
        model: db.Post,
        required: true,
        attributes: [],
        include: [
          {
            model: db.Group,
            required: true,
            where: { access: db.Group.ACCESS_PUBLIC },
            attributes: [],
            include: [
              {
                model: db.Community,
                required: true,
                where: { domain_id },
                attributes: [],
              },
            ],
          },
        ],
      },
    ],
    order: [["id", "asc"]],
  });
  return rows
    .filter((row) => row.content)
    .map((row) => `--- STATUS CHANGE ID ${row.id} ---\n\n${row.content}\n\n`)
    .join("");
}
if (import.meta.main) await runText(exportAllStatusChanges);
