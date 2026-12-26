import { setTimeout as delay } from "node:timers/promises";
import moment from "moment";
import { Op } from "sequelize";
import type { Database } from "../../models/types.js";

export async function purgeNotifications(
  db: Database,
  limit: number,
  kind: "anonymous" | "old",
) {
  const anonymous = kind === "anonymous";
  const before = (
    anonymous ? moment().subtract(3, "days") : moment().subtract(1, "year")
  ).toDate();
  const notifications = db.AcNotification.unscoped();
  let count = 0;
  // Rows disappear after each batch. Advancing an offset would skip
  // matching records. Only claim as many rows as still fit under the cap.
  while (count < limit) {
    const removed = await db.sequelize.transaction(async (transaction) => {
      const rows = await notifications.findAll({
        transaction,
        lock: { level: transaction.LOCK.UPDATE, of: notifications },
        skipLocked: true,
        limit: Math.min(100, limit - count),
        order: [["id", "asc"]],
        attributes: ["id"],
        ...(anonymous
          ? {
              include: [
                {
                  model: db.User.unscoped(),
                  attributes: [],
                  required: true,
                  where: {
                    created_at: { [Op.lte]: before },
                    profile_data: { [Op.contains]: { isAnonymousUser: true } },
                  },
                },
              ],
            }
          : { where: { created_at: { [Op.lte]: before } } }),
      });
      if (!rows.length) return 0;
      return notifications.destroy({
        where: { id: rows.map((row) => row.id) },
        transaction,
      });
    });
    if (!removed) break;
    count += removed;
    if (count < limit) await delay(anonymous ? 50 : 10);
  }
  return count;
}
