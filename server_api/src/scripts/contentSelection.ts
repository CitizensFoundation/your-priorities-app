import type { Transaction } from "sequelize";
import type { Database } from "../models/types.js";
import {
  ContentChanged,
  groupPointScope,
  withStableContent as runSelection,
} from "../utils/contentSelection.js";
import { CommandError } from "./command.js";

export { ContentChanged };

export function withStableContent<T>(
  db: Database,
  run: (transaction: Transaction) => Promise<T>,
) {
  return runSelection(
    db,
    run,
    new CommandError(
      "Content kept changing while acquiring locks. Retry the command.",
    ),
  );
}

/** Match the deletion and move order. Restoration must also lock hidden
 * and deleted rows, while recounts operate on published content only. */
export async function lockGroupDiscussions(
  db: Database,
  group_id: number,
  transaction: Transaction,
  operation: "restore" | "recount",
) {
  const restore = operation === "restore";
  const Post = restore ? db.Post.unscoped() : db.Post;
  const Point = restore ? db.Point.unscoped() : db.Point;
  const Group = restore ? db.Group.unscoped() : db.Group;
  const lock = {
    transaction,
    order: [["id", "asc"]] as const,
    lock: transaction.LOCK.UPDATE,
    attributes: ["id"] as const,
  };
  const posts = await Post.findAll({ ...lock, where: { group_id } });
  const where = groupPointScope(
    [group_id],
    posts.map(({ id }) => id),
  );
  const points = await Point.findAll({ ...lock, where });
  const group = await Group.findByPk(group_id, {
    attributes: ["id", "deleted", "configuration"],
    transaction,
    lock: transaction.LOCK.NO_KEY_UPDATE,
  });
  if (!group) throw new CommandError("Group not found");

  // Locked rows cannot leave. If content arrived while we waited, retry
  // from the posts instead of taking another lock behind the group.
  if (
    posts.length !== (await Post.count({ where: { group_id }, transaction })) ||
    points.length !== (await Point.count({ where, transaction }))
  )
    throw new ContentChanged();

  return { posts, points, group };
}
