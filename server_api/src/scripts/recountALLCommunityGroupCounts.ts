import type { Database } from "../models/types.js";
import { runCommand } from "./command.js";

export async function recountALLCommunityGroupCounts(db: Database) {
  const communities = await db.Community.findAll({
    attributes: ["id"],
    order: [["id", "ASC"]],
  });
  for (const community of communities)
    await db.sequelize.transaction(async (transaction) => {
      const counter_groups = await db.Group.count({
        where: { community_id: community.id },
        transaction,
      });
      await db.Community.update(
        { counter_groups },
        { where: { id: community.id }, transaction },
      );
    });
  return communities.length;
}
if (import.meta.main) await runCommand(recountALLCommunityGroupCounts);
