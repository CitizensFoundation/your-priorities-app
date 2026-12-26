import type { Database } from "../models/types.js";
import { CommandError } from "./command.js";

// Restore only the rows covered by the original maintenance commands. Do
// not publish drafts or reactivate accounts, ratings, or notifications.
export async function restore(
  db: Database,
  target: { group_id: number } | { id: number },
) {
  return db.sequelize.transaction(async (transaction) => {
    if ("group_id" in target) {
      const group = await db.Group.unscoped().findByPk(target.group_id, {
        transaction,
        lock: true,
        attributes: ["id", "deleted"],
      });
      if (!group) throw new CommandError("Group not found");
      await group.update({ deleted: false }, { transaction });
    }
    const posts = await db.Post.unscoped().findAll({
      where: target,
      attributes: ["id"],
      order: [["id", "asc"]],
      transaction,
      lock: true,
    });
    if ("id" in target && !posts.length)
      throw new CommandError("Post not found");
    const post_id = posts.map((post) => post.id);
    const points = await db.Point.unscoped().findAll({
      where: { post_id },
      attributes: ["id"],
      order: [["id", "asc"]],
      transaction,
      lock: true,
    });
    const point_id = points.map((point) => point.id);
    const restored = { deleted: false, deleted_at: null };
    await db.Post.unscoped().update(restored, {
      where: { id: post_id, deleted: true },
      transaction,
    });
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
