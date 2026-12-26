import type { Database } from "../../models/types.js";
import { CommandError } from "../command.js";

// The maintenance reports count memberships. Ad hoc contributors are counted
// separately by the API's community recount.
export async function updateGroupCounts(
  db: Database,
  group_id: number,
  updateUsers: boolean,
) {
  const { refreshPost, refreshPoint } =
    await import("../../utils/contentCounters.js");
  return db.sequelize.transaction(async (transaction) => {
    const group = await db.Group.findByPk(group_id, {
      attributes: ["id"],
      transaction,
      lock: true,
    });
    if (!group) throw new CommandError("Group not found");
    const posts = await db.Post.findAll({
      where: { group_id },
      attributes: ["id"],
      transaction,
      order: [["id", "asc"]],
      lock: true,
    });
    for (const post of posts) {
      await refreshPost(post.id, transaction);
      const points = await db.Point.findAll({
        where: { post_id: post.id },
        attributes: ["id"],
        order: [["id", "asc"]],
        transaction,
        lock: true,
      });
      for (const point of points) {
        await refreshPoint(point.id, transaction);
        const counter_revisions = await db.PointRevision.count({
          where: { point_id: point.id },
          transaction,
        });
        await point.update({ counter_revisions }, { transaction });
      }
    }
    const counter_points =
      (await db.Post.sum("counter_points", {
        where: { group_id },
        transaction,
      })) || 0;
    const fields = {
      counter_posts: posts.length,
      counter_points,
      ...(updateUsers && {
        counter_users: await group.countGroupUsers({ transaction }),
      }),
    };
    await group.update(fields, { transaction });
    return fields;
  });
}
