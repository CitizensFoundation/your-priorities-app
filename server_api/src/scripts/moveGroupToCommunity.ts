import type { Transaction } from "sequelize";
import { hiddenPointGroup } from "../services/engine/notifications/deliveryFilter.js";
import { moveCollection } from "./moveCollection.js";
import type { Database } from "../models/types.js";
import { type Args, positiveInt, CommandError, runCommand } from "./command.js";

export async function moveGroupToCommunity(
  db: Database,
  [value, destination]: Args,
) {
  const id = positiveInt(value, "group ID"),
    community_id = positiveInt(destination, "community ID");
  const { lockFolders, parentFolders, refreshLockedFolder } =
    await import("../utils/groupFolderCounters.js");
  async function sourceGroup(transaction?: Transaction) {
    const group = await db.Group.findByPk(id, {
      attributes: [
        "id",
        "name",
        "community_id",
        "in_group_folder_id",
        "is_group_folder",
      ],
      transaction,
      lock: transaction?.LOCK.NO_KEY_UPDATE,
    });
    if (!group) throw new CommandError("Group not found");
    if (group.community_id === null && group.name === hiddenPointGroup)
      throw new CommandError("Cannot transfer the shared news group");
    return group;
  }
  // Avoid scanning every community's stories for a rejected transfer.
  // Recheck under lock after moveCollection locks the group's points.
  await sourceGroup();
  return moveCollection(db, "group_id", id, async (transaction) => {
    const group = await sourceGroup(transaction);
    // A child attachment locks the destination folder before saving.
    // Include soft-deleted children so restoring them cannot split the tree.
    if (
      group.community_id !== community_id &&
      group.is_group_folder &&
      (await db.Group.unscoped().findOne({
        where: { in_group_folder_id: group.id },
        attributes: ["id"],
        transaction,
      }))
    )
      throw new CommandError("Cannot transfer a folder with child groups");
    // Lock the old path before the community, but sum its children only
    // after the transferred group has been detached.
    const folders =
      group.in_group_folder_id && group.community_id !== community_id
        ? await lockFolders(parentFolders([group]), transaction)
        : [];
    const community = await db.Community.findByPk(community_id, {
      attributes: ["id", "domain_id"],
      transaction,
      lock: transaction.LOCK.SHARE,
    });
    if (!community?.domain_id)
      throw new CommandError("Target community not found");
    if (group.community_id === community.id) return;
    await group.update(
      { community_id, in_group_folder_id: null },
      { transaction },
    );
    for (const folder of folders)
      await refreshLockedFolder(folder, transaction);
    return { community_id, domain_id: community.domain_id };
  });
}
if (import.meta.main) await runCommand(moveGroupToCommunity);
