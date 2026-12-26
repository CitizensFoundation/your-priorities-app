import type { Database } from "../models/types.js";
import { type Args, positiveInt, CommandError, runCommand } from "./command.js";

export async function moveCommunityToDomain(
  db: Database,
  [value, destination]: Args,
) {
  const id = positiveInt(value, "community ID"),
    domain_id = positiveInt(destination, "domain ID");
  return db.sequelize.transaction(async (transaction) => {
    if (
      !(await db.Domain.findByPk(domain_id, {
        attributes: ["id"],
        transaction,
        lock: transaction.LOCK.SHARE,
      }))
    )
      throw new CommandError("Target domain not found");
    const community = await db.Community.findByPk(id, {
      attributes: ["id", "domain_id"],
      transaction,
      lock: true,
    });
    if (!community) throw new CommandError("Community not found");
    if (community.domain_id === domain_id) return;
    await community.update(
      { domain_id, in_community_folder_id: null },
      { transaction },
    );
    const options = { where: { community_id: id }, transaction };
    await db.Point.update({ domain_id }, options);
    await db.AcActivity.update({ domain_id }, options);
  });
}
if (import.meta.main) await runCommand(moveCommunityToDomain);
