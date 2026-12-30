import type { Database } from "../models/types.js";
import { type Args, positiveInt, runReport } from "./command.js";
import { participation } from "./reports/participation.js";
export async function countGroup(db: Database, [id]: Args) {
  return participation(db, { groupId: positiveInt(id, "group ID") });
}
if (import.meta.main) await runReport(countGroup);
