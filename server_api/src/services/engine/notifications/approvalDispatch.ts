import { col, fn, Op, type Transaction, where } from "sequelize";
import type { Database, ModelRegistry } from "../../../models/types.js";
import queue from "../../workers/queue.cjs";

const type = "post-approval-delivery";
const batchSize = 100;
const leaseMs = 60_000;
const ready = new Date(0).toISOString();

// Persist only the notification reference. The delivery worker must still
// load current publication, subscription and access before building mail.
export function saveApprovalDelivery(
  db: ModelRegistry,
  activityId: number,
  notificationId: number,
  priority: "low" | "medium",
  transaction: Transaction,
) {
  return db.GeneralDataStore.create(
    { data: { type, activityId, notificationId, priority, leaseUntil: ready } },
    { transaction },
  );
}

function lease(value: string) {
  return fn("jsonb_set", col("data"), "{leaseUntil}", JSON.stringify(value));
}

// Claim a bounded batch without holding a database connection during Redis I/O.
// A stopped worker's claims expire. Replay only drains this activity's notices.
function claim(db: Database, activityId?: number) {
  return db.sequelize.transaction(async (transaction) => {
    const filter = { type, ...(activityId != null && { activityId }) };
    const rows = await db.GeneralDataStore.findAll({
      where: {
        [Op.and]: [
          where(col("data"), Op.contains, JSON.stringify(filter)),
          where(
            fn("jsonb_extract_path_text", col("data"), "leaseUntil"),
            Op.lte,
            new Date().toISOString(),
          ),
        ],
      },
      attributes: ["id", "data"],
      order: [["id", "asc"]],
      limit: batchSize,
      lock: transaction.LOCK.UPDATE,
      skipLocked: true,
      transaction,
    });
    if (!rows.length) return;
    const deliveries = rows.map(({ id, data }) => {
      const notificationId = data?.notificationId;
      const priority = data?.priority;
      if (
        typeof notificationId !== "number" ||
        !Number.isSafeInteger(notificationId) ||
        notificationId < 1 ||
        (priority !== "low" && priority !== "medium")
      )
        throw new Error("Invalid approval delivery " + id);
      return { id, notificationId, priority } as const;
    });
    const leaseUntil = new Date(Date.now() + leaseMs).toISOString();
    await db.GeneralDataStore.update(
      { data: lease(leaseUntil) },
      { where: { id: deliveries.map((entry) => entry.id) }, transaction },
    );
    return { deliveries, leaseUntil };
  });
}

export async function dispatchApprovalDeliveries(
  db: Database,
  activityId?: number,
) {
  for (;;) {
    const batch = await claim(db, activityId);
    if (!batch) return;
    const { deliveries, leaseUntil } = batch;
    let accepted = 0;
    try {
      // A dismissed notice stays dismissed, including during recovery.
      const notices = await db.AcNotification.findAll({
        attributes: ["id"],
        where: {
          id: deliveries.map((entry) => entry.notificationId),
          type: "notification.post.new",
        },
      });
      const active = new Set(notices.map(({ id }) => id));
      for (const { notificationId: id, priority } of deliveries) {
        if (active.has(id))
          await queue.enqueue(
            "process-notification-delivery",
            { id },
            priority,
            {
              jobId: `approval-delivery-${id}`,
              removeOnComplete: { age: 7 * 24 * 60 * 60 },
              attempts: 5,
              backoff: { type: "exponential", delay: 1000 },
            },
          );
        accepted++;
      }
    } finally {
      // A lost reply can leave an already accepted job pending. The stable
      // job ID deduplicates retries even if BullMQ has finished that job.
      const ids = deliveries.map((entry) => entry.id);
      const owned = where(
        col("data"),
        Op.contains,
        JSON.stringify({ type, leaseUntil }),
      );
      await db.sequelize.transaction(async (transaction) => {
        if (accepted)
          await db.GeneralDataStore.destroy({
            where: { id: ids.slice(0, accepted), [Op.and]: owned },
            transaction,
          });
        if (accepted < ids.length)
          await db.GeneralDataStore.update(
            { data: lease(ready) },
            {
              where: { id: ids.slice(accepted), [Op.and]: owned },
              transaction,
            },
          );
      });
    }
    if (deliveries.length < batchSize) return;
  }
}
