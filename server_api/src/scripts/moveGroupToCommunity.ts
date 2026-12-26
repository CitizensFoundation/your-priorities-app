import type { Database } from "../models/types.js";
import { type Args, positiveInt, CommandError, runCommand } from "./command.js";

export async function moveGroupToCommunity(
  db: Database,
  [value, destination]: Args,
) {
  const id = positiveInt(value, "group ID"),
    community_id = positiveInt(destination, "community ID");
  return db.sequelize.transaction(async (transaction) => {
    const community = await db.Community.findByPk(community_id, {
      attributes: ["id", "domain_id"],
      transaction,
      lock: transaction.LOCK.SHARE,
    });
    if (!community?.domain_id)
      throw new CommandError("Target community not found");
    const group = await db.Group.findByPk(id, {
      attributes: ["id", "community_id"],
      transaction,
      lock: true,
    });
    if (!group) throw new CommandError("Group not found");
    if (group.community_id === community.id) return;
    await group.update(
      { community_id, in_group_folder_id: null },
      { transaction },
    );
    const target = { community_id, domain_id: community.domain_id };
    await db.Point.update(target, { where: { group_id: id }, transaction });
    await db.AcActivity.update(target, {
      where: { group_id: id },
      transaction,
    });
  });
}
if (import.meta.main) await runCommand(moveGroupToCommunity);
