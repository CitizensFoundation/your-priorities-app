import type { Database } from "../models/types.js";
import { type Args, positiveInt, runCommand } from "./command.js";
import { movePosts } from "./movePosts.js";
export async function movePostToGroup(db: Database, [post, group]: Args) {
  return movePosts(
    db,
    [
      {
        id: positiveInt(post, "post ID"),
        group_id: positiveInt(group, "group ID"),
      },
    ],
    false,
  );
}
if (import.meta.main) await runCommand(movePostToGroup);
