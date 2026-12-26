import type { Database } from "../models/types.js";
import { type Args, positiveInt, runCommand } from "./command.js";
import { updateGroupCounts } from "./recount/group.js";
export async function recountGroup(db: Database, [id]: Args) {
  return updateGroupCounts(db, positiveInt(id, "group ID"), true);
}
if (import.meta.main) await runCommand(recountGroup);
