import type { Database } from "../../models/types.js";
import { type Args, positiveInt, runCommand } from "../command.js";

export async function copyPostWithOutAnyVotingOrActivities(
  _db: Database,
  [post, group]: Args,
) {
  const { copyPost } = await import("../../utils/copy_utils.js");
  const result = await copyPost(
    positiveInt(post, "post ID"),
    positiveInt(group, "group ID"),
    {
      copyPoints: true,
      skipEndorsementQualitiesAndRatings: true,
      skipActivities: true,
    },
  );
  return result.id;
}
if (import.meta.main) await runCommand(copyPostWithOutAnyVotingOrActivities);
