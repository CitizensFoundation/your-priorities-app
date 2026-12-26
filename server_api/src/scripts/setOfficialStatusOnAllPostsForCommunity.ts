import type { Database } from "../models/types.js";
import { type Args, integer, positiveInt, runCommand } from "./command.js";
import { communityPosts } from "./communityPosts.js";
export async function setOfficialStatusOnAllPostsForCommunity(
  db: Database,
  [value, status]: Args,
) {
  const communityId = positiveInt(value, "community ID");
  const official_status = integer(status, "official status");
  return db.sequelize.transaction(async (transaction) => {
    let changed = 0;
    for await (const ids of communityPosts(db, communityId, transaction)) {
      changed += (
        await db.Post.update(
          { official_status },
          { where: { id: ids }, transaction },
        )
      )[0];
    }
    return changed;
  });
}
if (import.meta.main) await runCommand(setOfficialStatusOnAllPostsForCommunity);
