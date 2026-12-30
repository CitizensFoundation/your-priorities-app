import type { Database } from "../models/types.js";
import { type Args, positiveInt, CommandError, runText } from "./command.js";
import { csv } from "./reports/csv.js";
export async function exportUsersForCommunity(db: Database, [id]: Args) {
  const source = await db.Community.findByPk(positiveInt(id, "community ID"), {
    attributes: ["id"],
  });
  if (!source) throw new CommandError("Community not found");
  const users = await source.getCommunityUsers({
    attributes: ["email", "name"],
    joinTableAttributes: [],
    order: [["id", "asc"]],
  });
  return csv(
    ["email", "name"],
    users.map((user) => [user.email, user.name]),
  );
}
if (import.meta.main) await runText(exportUsersForCommunity);
