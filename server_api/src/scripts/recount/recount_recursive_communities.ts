import type { Database } from "../../models/types.js";
import { runCommand } from "../command.js";
// Visited IDs belong to a single root. Each community contributes at most
// once, including when multiple paths converge or link back to an ancestor.
async function rollUp(db: Database, root: number) {
  return db.sequelize.transaction(async (transaction) => {
    const seen = new Set<number>(),
      users = new Set<number>(),
      pending = [root];
    let counter_groups = 0,
      counter_posts = 0,
      counter_points = 0;
    while (pending.length) {
      const id = pending.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const groups = await db.Group.findAll({
        attributes: ["id", "configuration", "counter_posts", "counter_points"],
        where: { community_id: id, is_group_folder: false },
        transaction,
        include: [
          { model: db.Community, required: true, attributes: [] },
          {
            model: db.User,
            as: "GroupUsers",
            required: false,
            attributes: ["id"],
            through: { attributes: [] },
          },
        ],
      });
      for (const group of groups) {
        const linked = group.configuration?.actAsLinkToCommunityId;
        if (linked) {
          pending.push(Number(linked));
          continue;
        }
        counter_groups++;
        counter_posts += group.counter_posts ?? 0;
        counter_points += group.counter_points ?? 0;
        for (const user of group.GroupUsers ?? []) users.add(user.id);
      }
    }
    await db.Community.update(
      {
        counter_users: users.size,
        counter_groups,
        counter_posts,
        counter_points,
      },
      { where: { id: root }, transaction },
    );
  });
}
export async function recountRecursiveCommunities(db: Database) {
  const roots = await db.Community.findAll({
    attributes: ["id"],
    where: { "configuration.recalculateCountersRecursively": true },
    order: [["id", "ASC"]],
  });
  for (const root of roots) await rollUp(db, root.id);
  return roots.length;
}
if (import.meta.main) await runCommand(recountRecursiveCommunities);
