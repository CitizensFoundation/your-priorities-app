import type { Database } from "../models/types.js";
import { runCommand } from "./command.js";

export async function deleteAllNewsFeeds(db: Database) {
  await db.sequelize.transaction(async (transaction) => {
    await db.AcNewsFeedItem.unscoped().truncate({ transaction });
    await db.AcNewsFeedProcessedRange.unscoped().truncate({ transaction });
  });
}
if (import.meta.main) await runCommand(deleteAllNewsFeeds);
