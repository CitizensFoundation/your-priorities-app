import type { Database } from "../models/types.js";
import { completed } from "../utils/callback.js";
import { type Args, CommandError, positiveInt, runCommand } from "./command.js";

export async function addRatingUsersToGroup(db: Database, [group]: Args) {
  const id = positiveInt(group, "group ID");
  return db.sequelize.transaction(async (transaction) => {
    // Lock the group before reading its ancestry. A concurrent transfer
    // can finish while this statement waits for the group.
    const target = await db.Group.findByPk(id, {
      attributes: ["community_id"],
      transaction,
      lock: transaction.LOCK.NO_KEY_UPDATE,
    });
    const community = await db.Community.findByPk(target?.community_id, {
      attributes: ["domain_id"],
      transaction,
      include: [{ model: db.Domain, required: true, attributes: ["id"] }],
    });
    const ypDomain = community?.Domain;
    if (!ypDomain)
      throw new CommandError("Group, community or domain not found");
    const ratings = await db.Rating.findAll({
      attributes: ["user_id"],
      transaction,
      raw: true,
      include: [
        { model: db.User, attributes: [], required: true },
        {
          model: db.Post,
          attributes: [],
          required: true,
          where: { group_id: id },
        },
      ],
    });
    const ids = new Set(ratings.map((row) => row.user_id));
    for (const userId of ids) {
      if (userId !== null)
        await completed((done) =>
          db.Group.addUserToGroupIfNeeded(
            id,
            { user: { id: userId }, ypDomain },
            done,
            transaction,
          ),
        );
    }
    return ids.size;
  });
}
if (import.meta.main) await runCommand(addRatingUsersToGroup);
