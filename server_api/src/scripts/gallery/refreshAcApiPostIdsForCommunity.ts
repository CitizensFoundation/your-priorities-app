import type { Database } from "../../models/types.js";
import { type Args, positiveInt, runCommand } from "../command.js";
import { setTimeout } from "node:timers/promises";
import { Op } from "sequelize";
import { inGroup } from "../reports/scope.js";
export async function refreshAcApiPostIdsForCommunity(
  db: Database,
  [value]: Args,
) {
  const communityId = positiveInt(value, "community ID");
  const { default: queue } = await import("../../services/workers/queue.cjs");
  let count = 0,
    last = 0;
  for (;;) {
    const posts = await db.Post.findAll({
      attributes: ["id"],
      where: { id: { [Op.gt]: last } },
      include: [inGroup(db, { communityId })],
      limit: 100,
      order: [["id", "asc"]],
    });
    if (!posts.length) return count;
    for (const post of posts) {
      if (count) await setTimeout(150);
      await queue.enqueue(
        "process-similarities",
        { type: "update-collection", postId: post.id },
        "low",
      );
      last = post.id;
      count++;
    }
  }
}
if (import.meta.main) await runCommand(refreshAcApiPostIdsForCommunity);
