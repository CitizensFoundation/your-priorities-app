import models from "../../models/index.cjs";
import type { DbId } from "../../models/methods.js";

async function ancestors(groupId: DbId) {
  const folders: number[] = [];
  let id = Number(groupId);
  const visited = new Set([id]);
  while (true) {
    const group = await models.Group.findByPk(id, {
      attributes: ["in_group_folder_id"],
    });
    if (!group?.in_group_folder_id) return folders;
    id = group.in_group_folder_id;
    if (visited.has(id)) throw new Error("Cycle in group folder hierarchy");
    if (folders.length >= 100)
      throw new Error("Group folder hierarchy exceeds 100 levels");
    visited.add(id);
    folders.push(id);
  }
}

export async function recountGroupFolder(groupId: DbId) {
  // Validate the entire path before changing any counters. Count the nearest
  // parent first, so its totals are included when updating higher folders.
  for (const id of await ancestors(groupId)) {
    const children = await models.Group.findAll({
      where: { in_group_folder_id: id },
      attributes: ["id", "counter_points", "counter_posts"],
      include: [
        {
          model: models.User,
          as: "GroupUsers",
          required: false,
          attributes: ["id"],
          through: { attributes: [] },
        },
      ],
    });
    const users = new Set<number>();
    let counter_posts = 0;
    let counter_points = 0;
    for (const child of children) {
      counter_posts += child.counter_posts ?? 0;
      counter_points += child.counter_points ?? 0;
      for (const user of child.GroupUsers ?? []) users.add(user.id);
    }
    await models.Group.update(
      { counter_posts, counter_points, counter_users: Math.max(users.size, 1) },
      { where: { id } },
    );
  }
}
