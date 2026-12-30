import type { Database } from "../../models/types.js";
import { CommandError, runCommand } from "../command.js";

export async function syncDatabase(db: Database) {
  // A development startup may already have done this work. Never race two
  // Sequelize sync calls or close the pool with an index still being created.
  if (
    db.initialization &&
    (process.env.NODE_ENV === "development" || process.env.FORCE_DB_SYNC)
  ) {
    await db.initialization;
  } else {
    await db.sequelize.sync();
    await db.Post.addFullTextIndex();
  }
  const columns = await db.sequelize.getQueryInterface().describeTable("posts");
  if (!columns.PostText)
    throw new CommandError("Failed to initialize post search");
}
if (import.meta.main) await runCommand(syncDatabase);
