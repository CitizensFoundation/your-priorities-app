import { moveCollection } from "./moveCollection.js";
import type { Database } from "../models/types.js";
import { type Args, positiveInt, CommandError, runCommand } from "./command.js";

export async function moveCommunityToDomain(
  db: Database,
  [value, destination]: Args,
) {
  const id = positiveInt(value, "community ID"),
    domain_id = positiveInt(destination, "domain ID");
  return moveCollection(db, "community_id", id, async (transaction) => {
    const community = await db.Community.findByPk(id, {
      attributes: ["id", "domain_id"],
      transaction,
      lock: transaction.LOCK.NO_KEY_UPDATE,
    });
    if (!community) throw new CommandError("Community not found");
    if (
      !(await db.Domain.findByPk(domain_id, {
        attributes: ["id"],
        transaction,
        lock: transaction.LOCK.SHARE,
      }))
    )
      throw new CommandError("Target domain not found");
    if (community.domain_id === domain_id) return;
    await community.update(
      { domain_id, in_community_folder_id: null },
      { transaction },
    );
    return { domain_id };
  });
}
if (import.meta.main) await runCommand(moveCommunityToDomain);
