import type { Database } from "../models/types.js";
import { type Args, positiveInt, runCommand } from "./command.js";
import { restore } from "./restore.js";
export async function undeleteGroupAndAllContent(db: Database, [id]: Args) {
  return restore(db, { group_id: positiveInt(id, "group ID") });
}
if (import.meta.main) await runCommand(undeleteGroupAndAllContent);
