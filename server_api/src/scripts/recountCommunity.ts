import type { Database } from "../models/types.js";
import { type Args, positiveInt, CommandError, runCommand } from "./command.js";

export async function recountCommunity(db: Database, [id]: Args) {
  const communityId = positiveInt(id, "community ID");
  const { refreshCommunity } = await import("../utils/contentCounters.js");
  await db.sequelize.transaction(async (transaction) => {
    const community = await db.Community.findByPk(communityId, {
      attributes: ["id"],
      transaction,
      lock: true,
    });
    if (!community) throw new CommandError("Community not found");
    await refreshCommunity(community.id, transaction);
  });
}
if (import.meta.main) await runCommand(recountCommunity);
