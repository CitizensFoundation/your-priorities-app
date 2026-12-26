import type { Database } from "../models/types.js";
import {
  type Args,
  CommandError,
  positiveInt,
  nonnegative,
  runCommand,
} from "./command.js";

export async function changeGroupPostCount(db: Database, [value, input]: Args) {
  const id = positiveInt(value, "Group ID");
  const counter_posts = nonnegative(input, "count");
  const [changed] = await db.Group.update({ counter_posts }, { where: { id } });
  if (!changed) throw new CommandError("Group not found");
  return changed;
}
if (import.meta.main) await runCommand(changeGroupPostCount);
