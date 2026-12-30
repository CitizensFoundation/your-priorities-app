import type { Database } from "../models/types.js";
import { runReport } from "./command.js";
import { Op } from "sequelize";
export async function showStatuses(db: Database) {
  return db.Post.findAll({
    attributes: ["id", "group_id", "official_status", "status"],
    where: { official_status: { [Op.ne]: 0 } },
    order: [["id", "asc"]],
  });
}
if (import.meta.main) await runReport(showStatuses);
