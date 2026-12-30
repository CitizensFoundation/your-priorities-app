import type { Database } from "../models/types.js";
import { type Args, positiveInt, runReport } from "./command.js";
import { participation } from "./reports/participation.js";
export async function countCommunity(db: Database, [id]: Args) {
  return participation(db, { communityId: positiveInt(id, "community ID") });
}
if (import.meta.main) await runReport(countCommunity);
