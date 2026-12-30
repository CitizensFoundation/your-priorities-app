import type { Database } from "../models/types.js";
import { type Args, CommandError, positiveInt, runCommand } from "./command.js";
import { communityPosts } from "./communityPosts.js";
import { withStableContent } from "./contentSelection.js";
export async function setNewUserForContentOfCommunity(
  db: Database,
  [value, author]: Args,
) {
  const communityId = positiveInt(value, "community ID");
  const user_id = positiveInt(author, "user ID");
  return withStableContent(db, async (transaction) => {
    const { posts, points } = await communityPosts(
      db,
      communityId,
      transaction,
      true,
    );
    const user = await db.User.findByPk(user_id, {
      attributes: ["id"],
      transaction,
      lock: transaction.LOCK.SHARE,
    });
    if (!user) throw new CommandError("User not found");
    const counts = { posts: 0, postRevisions: 0, points: 0, pointRevisions: 0 };
    for (const ids of posts) {
      counts.posts += (
        await db.Post.update({ user_id }, { where: { id: ids }, transaction })
      )[0];
      counts.postRevisions += (
        await db.PostRevision.update(
          { user_id },
          { where: { post_id: ids }, transaction },
        )
      )[0];
    }
    for (const pointIds of points) {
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
