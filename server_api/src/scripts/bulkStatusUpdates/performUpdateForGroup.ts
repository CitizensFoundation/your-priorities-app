import type { Database } from "../../models/types.js";
import { type Args, positiveInt, runCommand } from "../command.js";
import { announce } from "./announce.js";

export async function performUpdateForGroup(
  db: Database,
  [update, author, group]: Args,
) {
  return announce(
    db,
    positiveInt(update, "bulk update ID"),
    positiveInt(author, "author ID"),
    {
      groupId: positiveInt(group, "group ID"),
    },
  );
}
if (import.meta.main) await runCommand(performUpdateForGroup);
