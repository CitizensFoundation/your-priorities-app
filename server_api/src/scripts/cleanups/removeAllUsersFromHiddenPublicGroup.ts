import type { Database } from "../../models/types.js";
import { runCommand } from "../command.js";

export async function removeAllUsersFromHiddenPublicGroup(db: Database) {
  return db.sequelize.transaction(async (transaction) => {
    const target = await db.Group.findOne({
      where: { name: "hidden_public_group_for_domain_level_points" },
      attributes: ["id"],
      transaction,
      lock: true,
    });
    if (!target) return 0;
    const users = await target.getGroupUsers({
      attributes: ["id"],
      joinTableAttributes: [],
      transaction,
    });
    if (users.length)
      await target.removeGroupUsers(
        users.map(({ id }) => id),
        { transaction },
      );
    return users.length;
  });
}
if (import.meta.main) await runCommand(removeAllUsersFromHiddenPublicGroup);
