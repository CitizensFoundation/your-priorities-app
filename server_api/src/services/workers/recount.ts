import models from "../../models/index.cjs";
import type { DbId } from "../../models/methods.js";
import {
  parentFolders,
  refreshFolders,
} from "../../utils/groupFolderCounters.js";

export async function recountGroupFolder(groupId: DbId) {
  await models.sequelize.transaction(async (transaction) => {
    const group = await models.Group.findByPk(groupId, {
      attributes: ["in_group_folder_id", "community_id"],
      lock: transaction.LOCK.NO_KEY_UPDATE,
      transaction,
    });
    if (group?.in_group_folder_id)
      await refreshFolders(parentFolders([group]), transaction);
  });
}
