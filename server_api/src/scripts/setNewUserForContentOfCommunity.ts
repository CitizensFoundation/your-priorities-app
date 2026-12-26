import type { Database } from "../models/types.js";
import { type Args, CommandError, positiveInt, runCommand } from "./command.js";
import { communityPosts } from "./communityPosts.js";
export async function setNewUserForContentOfCommunity(
  db: Database,
  [value, author]: Args,
) {
  const communityId = positiveInt(value, "community ID");
  const user_id = positiveInt(author, "user ID");
  return db.sequelize.transaction(async (transaction) => {
    const user = await db.User.findByPk(user_id, {
      attributes: ["id"],
      transaction,
      lock: transaction.LOCK.SHARE,
    });
    if (!user) throw new CommandError("User not found");
    const counts = { posts: 0, postRevisions: 0, points: 0, pointRevisions: 0 };
    for await (const ids of communityPosts(db, communityId, transaction)) {
      const rows = await db.Point.findAll({
        attributes: ["id"],
        where: { post_id: ids },
        order: [["id", "ASC"]],
        transaction,
        lock: true,
      });
      const pointIds = rows.map((row) => row.id);
      counts.posts += (
        await db.Post.update({ user_id }, { where: { id: ids }, transaction })
      )[0];
      counts.postRevisions += (
        await db.PostRevision.update(
          { user_id },
          { where: { post_id: ids }, transaction },
        )
      )[0];
      if (!pointIds.length) continue;
      counts.points += (
        await db.Point.update(
          { user_id },
          { where: { id: pointIds }, transaction },
        )
      )[0];
      counts.pointRevisions += (
        await db.PointRevision.update(
          { user_id },
          { where: { point_id: pointIds }, transaction },
        )
      )[0];
    }
    return counts;
  });
}
if (import.meta.main) await runCommand(setNewUserForContentOfCommunity);
