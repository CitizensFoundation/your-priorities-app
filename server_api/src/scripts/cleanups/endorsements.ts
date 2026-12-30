import type { Database } from "../../models/types.js";
import { type Args, positiveInt } from "../command.js";

export async function clearVotes(
  db: Database,
  [group]: Args,
  includeUnpublished: boolean,
) {
  const group_id = positiveInt(group, "group ID");
  return db.sequelize.transaction(async (transaction) => {
    const table = includeUnpublished ? db.Post.unscoped() : db.Post;
    const posts = await table.findAll({
      where: { group_id },
      attributes: ["id"],
      transaction,
      lock: true,
      order: [["id", "asc"]],
    });
    let removed = 0;
    for (let i = 0; i < posts.length; i += 500) {
      const ids = posts.slice(i, i + 500).map((post) => post.id);
      const [count] = await db.Endorsement.update(
        { deleted: true },
        { where: { post_id: ids }, transaction },
      );
      removed += count;
      await table.update(
        { counter_endorsements_up: 0, counter_endorsements_down: 0 },
        { where: { id: ids, group_id }, transaction },
      );
    }
    return removed;
  });
}
