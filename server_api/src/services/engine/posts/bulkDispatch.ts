import { col, Op, type Transaction, where } from "sequelize";
import models from "../../../models/index.cjs";
import type { Database } from "../../../models/types.js";
import { hasPendingBulkDispatches } from "../../../models/bulk_status_update.js";
import queue from "../../workers/queue.cjs";
import log from "../../../utils/loggerTs.js";

const batchSize = 100;
const leaseMs = 60_000;
const announcement = "bulk-status-announcement";

function enqueueActivity(activityId: number, jobId: string) {
  // Keep the same job ID across a lost Redis reply or a crash before
  // database acknowledgment, including jobs already processed by BullMQ.
  return queue.enqueue("process-activity", { id: activityId }, "high", {
    jobId,
    removeOnComplete: { age: 7 * 24 * 60 * 60 },
  });
}

// Manual commands can publish just a subset of a plan. Their pending work
// must neither mark the bulk mail plan sent nor prevent subsequent subsets.
export function saveAnnouncementDispatch(
  db: Database,
  bulkStatusUpdateId: number,
  activityId: number,
  transaction: Transaction,
) {
  return db.GeneralDataStore.create(
    { data: { type: announcement, bulkStatusUpdateId, activityId } },
    { transaction },
  );
}

export async function dispatchAnnouncements(
  db: Database,
  bulkStatusUpdateId?: number,
) {
  const filter = {
    type: announcement,
    ...(bulkStatusUpdateId && { bulkStatusUpdateId }),
  };
  for (;;) {
    const pending = await db.GeneralDataStore.findAll({
      where: where(col("data"), Op.contains, JSON.stringify(filter)),
      attributes: ["id", "data"],
      order: [["id", "asc"]],
      limit: batchSize,
    });
    for (const row of pending) {
      const id = row.data?.activityId;
      if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1)
        throw new Error("Invalid bulk announcement activity ID");
      await enqueueActivity(id, `bulk-announcement-${id}`);
      await row.destroy();
    }
    if (pending.length < batchSize) return;
  }
}

function lockUpdate(id: number, transaction: Transaction) {
  return models.BulkStatusUpdate.findByPk(id, {
    attributes: ["id", "sent_at"],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
}

// The first pending activity gates the batch. A crashed worker's lease
// expires, and no database transaction stays open while waiting for Redis.
function claim(id: number) {
  return models.sequelize.transaction(async (transaction) => {
    const update = await lockUpdate(id, transaction);
    const where = { bulk_status_update_id: id };
    if (!update) {
      // Older clients could remove an update during a failed dispatch.
      // Keep its work recoverable if an administrator restores the update.
      log.warn("Pending bulk update unavailable", { bulkStatusUpdateId: id });
      return;
    }
    if (update.sent_at) {
      await models.BulkStatusDispatch.destroy({ where, transaction });
      return;
    }
    const rows = await models.BulkStatusDispatch.findAll({
      where,
      attributes: ["activity_id", "lease_until"],
      order: [["activity_id", "asc"]],
      limit: batchSize,
      transaction,
    });
    if (
      !rows.length ||
      (rows[0].lease_until && rows[0].lease_until.getTime() > Date.now())
    )
      return;
    const ids = rows.map((row) => row.activity_id);
    const lease_until = new Date(Date.now() + leaseMs);
    await models.BulkStatusDispatch.update(
      { lease_until },
      {
        where: { ...where, activity_id: ids },
        transaction,
      },
    );
    return { ids, lease_until };
  });
}

// Acknowledge just the accepted prefix, even when the next enqueue fails.
// The final acknowledgment and sent_at must commit together.
async function acknowledge(
  id: number,
  ids: number[],
  lease_until: Date,
  accepted: number,
) {
  return models.sequelize.transaction(async (transaction) => {
    const update = await lockUpdate(id, transaction);
    if (!update || update.sent_at) return false;
    const where = { bulk_status_update_id: id, lease_until };
    if (accepted)
      await models.BulkStatusDispatch.destroy({
        where: { ...where, activity_id: ids.slice(0, accepted) },
        transaction,
      });
    if (accepted < ids.length) {
      await models.BulkStatusDispatch.update(
        { lease_until: null },
        { where, transaction },
      );
      return false;
    }
    const more = await hasPendingBulkDispatches(models, id, transaction);
    if (!more) await update.update({ sent_at: new Date() }, { transaction });
    return more;
  });
}

export async function dispatchBulkActivities(id: number) {
  for (;;) {
    const batch = await claim(id);
    if (!batch) return;
    let accepted = 0;
    let more;
    try {
      for (const activityId of batch.ids) {
        await enqueueActivity(activityId, `bulk-activity-${id}-${activityId}`);
        accepted++;
      }
    } finally {
      more = await acknowledge(id, batch.ids, batch.lease_until, accepted);
    }
    if (!more) return;
  }
}

/** Resume committed work only. Recovery never applies a plan or creates activities. */
export async function recoverBulkDispatches() {
  const pending = await models.BulkStatusDispatch.findAll({
    attributes: ["bulk_status_update_id"],
    where: {
      [Op.or]: [
        { lease_until: null },
        { lease_until: { [Op.lte]: new Date() } },
      ],
    },
    group: ["bulk_status_update_id"],
    order: [["bulk_status_update_id", "asc"]],
  });
  for (const row of pending) {
    try {
      await dispatchBulkActivities(row.bulk_status_update_id);
    } catch (error) {
      log.error("Bulk activity dispatch failed", {
        bulkStatusUpdateId: row.bulk_status_update_id,
        error,
      });
    }
  }
  await dispatchAnnouncements(models);
}
