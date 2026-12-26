import type { Database } from "../models/types.js";
import { type Args, runCommand } from "./command.js";
import { clearVotes } from "./cleanups/endorsements.js";

// The older clear command includes archived and unpublished posts.
export function clearAllEndorsementInGroup(db: Database, args: Args) {
  return clearVotes(db, args, true);
}
if (import.meta.main) await runCommand(clearAllEndorsementInGroup);
