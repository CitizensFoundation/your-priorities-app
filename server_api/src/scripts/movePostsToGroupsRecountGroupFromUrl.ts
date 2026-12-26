import type { Database } from "../models/types.js";
import { type Args, positiveInt, runReport } from "./command.js";
import { movePosts } from "./movePosts.js";
import { inputRows, linkTo } from "./csvInput.js";
export async function movePostsToGroupsRecountGroupFromUrl(
  db: Database,
  [source, base]: Args,
) {
  const changes = (await inputRows(source, 2)).map(([post, group]) => ({
    id: positiveInt(post, "post ID"),
    group_id: positiveInt(group, "group ID"),
  }));
  await movePosts(db, changes, true);
  return changes.map((change) => linkTo(base, "post", change.id));
}
if (import.meta.main) await runReport(movePostsToGroupsRecountGroupFromUrl);
