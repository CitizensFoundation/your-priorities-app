import type { Database } from "../models/types.js";
import { type Args, runCommand } from "./command.js";
import { grantAll } from "./grantAll.js";

export function setMemberOfAll(db: Database, args: Args) {
  return grantAll(db, args, "member");
}
if (import.meta.main) await runCommand(setMemberOfAll);
