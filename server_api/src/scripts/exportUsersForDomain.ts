import type { Database } from "../models/types.js";
import { type Args, positiveInt, CommandError, runText } from "./command.js";
import { csv } from "./reports/csv.js";
export async function exportUsersForDomain(db: Database, [id]: Args) {
  const source = await db.Domain.findByPk(positiveInt(id, "domain ID"), {
    attributes: ["id"],
  });
  if (!source) throw new CommandError("Domain not found");
  const users = await source.getDomainUsers({
    attributes: ["email", "name", "ssn"],
    joinTableAttributes: [],
    order: [["id", "asc"]],
  });
  return csv(
    ["email", "name", "kt"],
    users.map((user) => [user.email, user.name, user.ssn]),
  );
}
if (import.meta.main) await runText(exportUsersForDomain);
