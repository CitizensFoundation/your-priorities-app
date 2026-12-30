import type { Database } from "../models/types.js";
import { runReport } from "./command.js";

export async function countDelayedNotifications(db: Database) {
  const rows = await db.AcDelayedNotification.findAll({
    attributes: ["id", "user_id"],
    order: [["id", "asc"]],
    include: [
      {
        model: db.AcNotification,
        as: "AcNotifications",
        attributes: ["id"],
        through: { attributes: [] },
        required: false,
      },
    ],
  });
  return rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    notifications: row.AcNotifications?.length ?? 0,
  }));
}
if (import.meta.main) await runReport(countDelayedNotifications);
