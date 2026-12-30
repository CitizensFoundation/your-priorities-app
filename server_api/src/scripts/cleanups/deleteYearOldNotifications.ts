import type { Database } from "../../models/types.js";
import { type Args, nonnegative, runCommand } from "../command.js";
import { purgeNotifications } from "./notifications.js";

export function deleteYearOldNotifications(
  db: Database,
  [limit = "1000000"]: Args,
) {
  return purgeNotifications(db, nonnegative(limit, "limit"), "old");
}
if (import.meta.main) await runCommand(deleteYearOldNotifications);
