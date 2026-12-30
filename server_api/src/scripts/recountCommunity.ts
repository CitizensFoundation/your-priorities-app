import type { Database } from "../models/types.js";
import { withStableContent } from "./contentSelection.js";
import { type Args, positiveInt, CommandError, runCommand } from "./command.js";

export async function recountCommunity(db: Database, [id]: Args) {
  const communityId = positiveInt(id, "community ID");
  const { refreshCommunity } = await import("../utils/contentCounters.js");
  await withStableContent(db, (transaction) =>
    refreshCommunity(
      communityId,
      transaction,
      new CommandError("Community not found"),
    ),
  );
}
if (import.meta.main) await runCommand(recountCommunity);
