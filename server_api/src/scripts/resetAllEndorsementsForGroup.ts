import type { Database } from "../models/types.js";
import { type Args, runCommand } from "./command.js";
import { clearVotes } from "./cleanups/endorsements.js";

export function resetAllEndorsementsForGroup(db: Database, args: Args) {
  return clearVotes(db, args, false);
}
if (import.meta.main) await runCommand(resetAllEndorsementsForGroup);
