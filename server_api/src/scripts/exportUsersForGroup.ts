import type { Database } from "../models/types.js";
import { type Args, positiveInt, CommandError, runText } from "./command.js";
import { csv } from "./reports/csv.js";
export async function exportUsersForGroup(db: Database, [id]: Args) {
  const source = await db.Group.findByPk(positiveInt(id, "group ID"), {
    attributes: ["id"],
  });
  if (!source) throw new CommandError("Group not found");
  const users = await source.getGroupUsers({
    attributes: ["email", "name"],
    joinTableAttributes: [],
    order: [["id", "asc"]],
  });
  return csv(
    ["email", "name"],
    users.map((user) => [user.email, user.name]),
  );
}
if (import.meta.main) await runText(exportUsersForGroup);
