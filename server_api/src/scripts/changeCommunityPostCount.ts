import type { Database } from "../models/types.js";
import {
  type Args,
  CommandError,
  positiveInt,
  nonnegative,
  runCommand,
} from "./command.js";

export async function changeCommunityPostCount(
  db: Database,
  [value, input]: Args,
) {
  const id = positiveInt(value, "Community ID");
  const counter_posts = nonnegative(input, "count");
  const [changed] = await db.Community.update(
    { counter_posts },
    { where: { id } },
  );
  if (!changed) throw new CommandError("Community not found");
  return changed;
}
if (import.meta.main) await runCommand(changeCommunityPostCount);
