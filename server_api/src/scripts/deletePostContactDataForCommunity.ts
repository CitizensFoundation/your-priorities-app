import type { Database } from "../models/types.js";
import { type Args, positiveInt, runCommand } from "./command.js";

export async function deletePostContactDataForCommunity(
  db: Database,
  [community]: Args,
) {
  const community_id = positiveInt(community, "community ID");
  return db.sequelize.transaction(async (transaction) => {
    const posts = await db.Post.findAll({
      attributes: ["id", "data"],
      transaction,
      lock: { level: transaction.LOCK.UPDATE, of: db.Post },
      order: [["id", "asc"]],
      include: [
        {
          model: db.Group,
          attributes: [],
          required: true,
          where: { community_id },
          include: [{ model: db.Community, required: true, attributes: [] }],
        },
      ],
    });
    let count = 0;
    for (const post of posts) {
      if (!post.data?.contact) continue;
      await post.update(
        { data: { ...post.data, contact: {} } },
        { transaction },
      );
      count++;
    }
    return count;
  });
}
if (import.meta.main) await runCommand(deletePostContactDataForCommunity);
