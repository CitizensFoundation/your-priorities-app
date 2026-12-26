import { Op, type Transaction } from "sequelize";
import type { Database } from "../models/types.js";
import { CommandError } from "./command.js";

// Sequelize bulk updates ignore include. Lock the active parents and work on
// explicit batches of post IDs so a missing join cannot widen the update.
export async function* communityPosts(
  db: Database,
  communityId: number,
  transaction: Transaction,
) {
  const community = await db.Community.findByPk(communityId, {
    attributes: ["id"],
    transaction,
    lock: transaction.LOCK.SHARE,
  });
  if (!community) throw new CommandError("Community not found");
  const groups = await db.Group.findAll({
    attributes: ["id"],
    where: { community_id: community.id },
    order: [["id", "ASC"]],
    transaction,
    lock: transaction.LOCK.SHARE,
  });
  const groupIds = groups.map((group) => group.id);
  let last = 0;
  while (groupIds.length) {
    const rows = await db.Post.findAll({
      attributes: ["id"],
      where: { group_id: groupIds, id: { [Op.gt]: last } },
      transaction,
      lock: true,
      order: [["id", "ASC"]],
      limit: 500,
    });
    if (!rows.length) break;
    last = rows[rows.length - 1].id;
    yield rows.map((row) => row.id);
  }
}
