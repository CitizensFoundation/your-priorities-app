import type { Database } from "../models/types.js";
import { type Args, positiveInt, runCommand } from "./command.js";
import { restore } from "./restore.js";
export async function undeletePost(db: Database, [id]: Args) {
  return restore(db, { id: positiveInt(id, "post ID") });
}
if (import.meta.main) await runCommand(undeletePost);
