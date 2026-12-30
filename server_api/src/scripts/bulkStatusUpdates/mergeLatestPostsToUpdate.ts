import type { Database } from "../../models/types.js";
import {
  hasPendingBulkDispatches,
  statusEntry,
} from "../../models/bulk_status_update.js";
import {
  type Args,
  CommandError,
  positiveInt,
  runCommand,
} from "../command.js";

export async function mergeLatestPostsToUpdate(db: Database, [value]: Args) {
  const id = positiveInt(value, "bulk update ID");
  return db.sequelize.transaction(async (transaction) => {
    const update = await db.BulkStatusUpdate.findByPk(id, {
      transaction,
      lock: true,
    });
    if (!update?.config?.groups || !update.community_id)
      throw new CommandError("Missing bulk update or community");
    if (update.sent_at || (await hasPendingBulkDispatches(db, id, transaction)))
      throw new CommandError("Bulk update already applied");
    const groups = [];
    for (const group of update.config.groups) {
      const available = await db.Post.findAll({
        where: { group_id: group.id },
        attributes: ["id", "name", "location", "official_status"],
        transaction,
        include: [
          {
            model: db.Group,
            required: true,
            attributes: [],
            where: { community_id: update.community_id },
          },
        ],
        order: [["id", "asc"]],
      });
      const pending = new Map(available.map((post) => [post.id, post]));
      const kept = group.posts.filter((post) =>
        pending.delete(Number(post.id)),
      );
      groups.push({
        ...group,
        posts: [...kept, ...Array.from(pending.values(), statusEntry)],
      });
    }
    await update.update(
      { config: { ...update.config, groups } },
      { transaction },
    );
  });
}
if (import.meta.main) await runCommand(mergeLatestPostsToUpdate);
