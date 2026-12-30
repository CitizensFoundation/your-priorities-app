import type { Database } from "../models/types.js";
import { type Args, positiveInt, runReport } from "./command.js";
import { Op } from "sequelize";
import { voterTotals } from "./reports/participation.js";
import { inPost } from "./reports/scope.js";
export async function showUniqueVotersInCommunity(
  db: Database,
  [id, option]: Args,
) {
  const scope = { communityId: positiveInt(id, "community ID") };
  const entries = await db.Endorsement.findAll({
    attributes: ["user_id"],
    where: { value: { [Op.ne]: 0 } },
    include: [
      inPost(db, scope),
      { model: db.User, attributes: ["id", "ssn", "name"], required: false },
    ],
    order: [["id", "asc"]],
  });
  const voters = new Map<string, { ssn: string | null; name: string | null }>();
  for (const { User, user_id } of entries) {
    if (user_id === null) continue;
    const key = User?.ssn ? "ssn:" + User.ssn : "user:" + user_id;
    if (!voters.has(key))
      voters.set(key, { ssn: User?.ssn ?? null, name: User?.name ?? null });
  }
  return {
    ...voterTotals(entries.length, voters.size),
    ...(option === "--include-identifiers" && {
      identities: [...voters.values()],
    }),
  };
}
if (import.meta.main) await runReport(showUniqueVotersInCommunity);
