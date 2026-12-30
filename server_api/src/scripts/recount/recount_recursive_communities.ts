import type { Database } from "../../models/types.js";
import { runCommand } from "../command.js";

export async function recountRecursiveCommunities(db: Database) {
  const { refreshRecursiveCommunity } =
    await import("../../utils/contentCounters.js");
  const where = { "configuration.recalculateCountersRecursively": true };
  const roots = await db.Community.findAll({
    attributes: ["id"],
    where,
    order: [["id", "ASC"]],
  });
  for (const root of roots)
    await db.sequelize.transaction(async (transaction) => {
      const community = await db.Community.findOne({
        where: { ...where, id: root.id },
        attributes: ["id"],
        lock: transaction.LOCK.NO_KEY_UPDATE,
        transaction,
      });
      if (community) await refreshRecursiveCommunity(community, transaction);
    });
  return roots.length;
}
if (import.meta.main) await runCommand(recountRecursiveCommunities);
