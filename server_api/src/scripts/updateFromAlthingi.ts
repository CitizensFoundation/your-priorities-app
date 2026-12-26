import type { Database } from "../models/types.js";
import {
  type Args,
  positiveInt,
  argument,
  CommandError,
  runCommand,
} from "./command.js";
import { issues } from "./althingi/feed.js";
import { saveIssue } from "./althingi/save.js";
export async function updateFromAlthingi(
  db: Database,
  [session, domain, user, mapping, mode]: Args,
) {
  const sessionId = String(positiveInt(session, "session number"));
  const domainId = positiveInt(domain, "domain ID");
  const userId = positiveInt(user, "import user ID");
  const groups = new Map<number, number>();
  for (const pair of argument(mapping, "category mapping").split(":")) {
    const parts = pair.split("=");
    const category = positiveInt(parts[0], "category ID");
    if (parts.length !== 2 || category > 11 || groups.has(category))
      throw new CommandError("Invalid category mapping");
    groups.set(category, positiveInt(parts[1], "group ID"));
  }
  if (!(await db.User.findByPk(userId, { attributes: ["id"] })))
    throw new CommandError("Import user not found");
  const totals = { created: 0, updated: 0, unchanged: 0 };
  for await (const issue of issues(sessionId, groups)) {
    const result = await saveIssue(
      db,
      issue,
      domainId,
      userId,
      mode === "activityEnabled",
    );
    totals[result]++;
  }
  return totals;
}
if (import.meta.main) await runCommand(updateFromAlthingi);
