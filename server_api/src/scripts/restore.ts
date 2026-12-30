import type { Transaction } from "sequelize";
import type { Database } from "../models/types.js";
import { CommandError } from "./command.js";
import { lockGroupDiscussions, withStableContent } from "./contentSelection.js";

type Target = { group_id: number } | { id: number };

async function lockTarget(
  db: Database,
  target: Target,
  transaction: Transaction,
) {
  if ("group_id" in target) {
    const { group, posts, points } = await lockGroupDiscussions(
      db,
      target.group_id,
      transaction,
      "restore",
    );
    await group.update({ deleted: false }, { transaction });
    return { posts, points };
  }
  const lock = {
    attributes: ["id"] as const,
    transaction,
    lock: transaction.LOCK.UPDATE,
  };
  const post = await db.Post.unscoped().findByPk(target.id, lock);
  if (!post) throw new CommandError("Post not found");
  const points = await db.Point.unscoped().findAll({
    ...lock,
    where: { post_id: post.id },
    order: [["id", "asc"]],
  });
  return { posts: [post], points };
}

// Restore only the rows covered by the original maintenance commands. Do
// not publish drafts or reactivate accounts, ratings, or notifications.
export async function restore(db: Database, target: Target) {
  return withStableContent(db, async (transaction) => {
    const { posts, points } = await lockTarget(db, target, transaction);
    const post_id = posts.map((post) => post.id);
    const point_id = points.map((point) => point.id);
    const restored = { deleted: false, deleted_at: null };
    const [, restoredPosts] = await db.Post.unscoped().update(restored, {
      where: { id: post_id, deleted: true },
      returning: ["id"],
      transaction,
    });
    // A group selection can also contain live posts. Leave their separately
    // removed revisions alone.
    if (restoredPosts.length)
      await db.PostRevision.unscoped().update(
        { deleted: false },
        {
          where: {
            post_id: restoredPosts.map((post) => post.id),
            deleted: true,
          },
          transaction,
        },
      );
    await db.Endorsement.unscoped().update(
      { deleted: false },
      { where: { post_id, deleted: true }, transaction },
    );
    await db.Point.unscoped().update(restored, {
      where: { id: point_id, deleted: true },
      transaction,
    });
    await db.PointQuality.unscoped().update(
      { deleted: false },
      { where: { point_id, deleted: true }, transaction },
    );
    await db.PointRevision.unscoped().update(
      { deleted: false },
      { where: { point_id, deleted: true }, transaction },
    );
    return { posts: post_id.length, points: point_id.length };
  });
}
