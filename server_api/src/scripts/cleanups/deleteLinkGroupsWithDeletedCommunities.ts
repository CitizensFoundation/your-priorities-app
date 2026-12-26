import { Op } from "sequelize";
import type { Database } from "../../models/types.js";
import { type Args, nonnegative, runCommand } from "../command.js";

export async function deleteLinkGroupsWithDeletedCommunities(
  db: Database,
  [maximum = "1000"]: Args,
) {
  const limit = nonnegative(maximum, "limit");
  let count = 0;
  let last = 0;
  while (count < limit) {
    const batch = await db.sequelize.transaction(async (transaction) => {
      const groups = await db.Group.findAll({
        where: { id: { [Op.gt]: last } },
        attributes: ["id", "configuration"],
        limit: 100,
        order: [["id", "asc"]],
        transaction,
        lock: true,
      });
      if (!groups.length) return null;
      const links = groups.flatMap((group) => {
        const target = group.configuration?.actAsLinkToCommunityId;
        if (
          !target ||
          !/^\d+$/.test(String(target)) ||
          Number(target) <= 0 ||
          !Number.isSafeInteger(Number(target))
        )
          return [];
        return [{ id: group.id, target: Number(target) }];
      });
      const active = await db.Community.findAll({
        where: { id: links.map((row) => row.target) },
        attributes: ["id"],
        transaction,
      });
      const available = new Set(active.map((row) => row.id));
      const ids = links
        .filter((link) => !available.has(link.target))
        .slice(0, limit - count)
        .map((link) => link.id);
      if (ids.length)
        await db.Group.update(
          { deleted: true },
          { where: { id: ids }, transaction },
        );
      return { count: ids.length, last: groups.at(-1)!.id };
    });
    if (!batch) break;
    count += batch.count;
    last = batch.last;
  }
  return count;
}
if (import.meta.main) await runCommand(deleteLinkGroupsWithDeletedCommunities);
