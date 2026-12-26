import type { Database } from "../models/types.js";
import { runCommand } from "./command.js";
import { Op } from "sequelize";
export async function recountAll(db: Database) {
  const { refreshPost } = await import("../utils/contentCounters.js");
  let last = 0,
    count = 0;
  for (;;) {
    const batch = await db.sequelize.transaction(async (transaction) => {
      const posts = await db.Post.findAll({
        attributes: ["id"],
        where: { id: { [Op.gt]: last } },
        order: [["id", "ASC"]],
        limit: 100,
        transaction,
        lock: true,
      });
      for (const post of posts) await refreshPost(post.id, transaction);
      return posts;
    });
    if (!batch.length) return count;
    count += batch.length;
    last = batch[batch.length - 1].id;
  }
}
if (import.meta.main) await runCommand(recountAll);
