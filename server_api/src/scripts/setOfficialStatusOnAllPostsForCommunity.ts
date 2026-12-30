import type { Database } from "../models/types.js";
import { type Args, integer, positiveInt, runCommand } from "./command.js";
import { communityPosts } from "./communityPosts.js";
import { withStableContent } from "./contentSelection.js";
export async function setOfficialStatusOnAllPostsForCommunity(
  db: Database,
  [value, status]: Args,
) {
  const communityId = positiveInt(value, "community ID");
  const official_status = integer(status, "official status");
  return withStableContent(db, async (transaction) => {
    const { posts } = await communityPosts(db, communityId, transaction);
    let changed = 0;
    for (const ids of posts) {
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
