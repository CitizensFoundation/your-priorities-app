import { Op } from "sequelize";
import moment from "moment";
import type { Database } from "../../../models/types.js";

/**
 * The legacy producer is disabled and the old cron never dispatched digests.
 * Retain a read-only way to inspect the backlog without resending old mail.
 */
export async function pendingDigests(db: Database, now = new Date()) {
  const totals = [];
  for (const [frequency, units, interval] of [
    [1, 1, "hours"],
    [2, 1, "days"],
    [3, 7, "days"],
    [4, 14, "days"],
    [5, 1, "months"],
  ] as const) {
    const before = moment(now).subtract(units, interval).toDate();
    const count = await db.AcDelayedNotification.count({
      where: { frequency, delivered: false, created_at: { [Op.lt]: before } },
      distinct: true,
      include: [
        { model: db.User, required: true, attributes: [] },
        {
          model: db.AcNotification,
          as: "AcNotifications",
          required: true,
          attributes: [],
          through: { attributes: [] },
        },
      ],
    });
    totals.push({ frequency, count });
  }
  return totals;
}
if (import.meta.main) {
  const { default: db } = await import("../../../models/index.cjs");
  try {
    console.table(await pendingDigests(db));
  } finally {
    await db.sequelize.close();
  }
}
