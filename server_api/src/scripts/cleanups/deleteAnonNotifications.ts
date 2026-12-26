import type { Database } from "../../models/types.js";
import { type Args, nonnegative, runCommand } from "../command.js";
import { purgeNotifications } from "./notifications.js";

export function deleteAnonNotifications(db: Database, [limit = "1000"]: Args) {
  return purgeNotifications(db, nonnegative(limit, "limit"), "anonymous");
}
if (import.meta.main) await runCommand(deleteAnonNotifications);
