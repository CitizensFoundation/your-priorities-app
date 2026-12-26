import type { Database } from "../models/types.js";
import { completed } from "../utils/callback.js";
import { type Args, CommandError, positiveInt, runCommand } from "./command.js";

export async function addRatingUsersToGroup(db: Database, [group]: Args) {
  const id = positiveInt(group, "group ID");
  return db.sequelize.transaction(async (transaction) => {
    const target = await db.Group.findByPk(id, {
      attributes: ["id"],
      transaction,
      lock: { level: transaction.LOCK.UPDATE, of: db.Group },
      include: [
        {
          model: db.Community,
          required: true,
          attributes: ["id"],
          include: [{ model: db.Domain, required: true, attributes: ["id"] }],
        },
      ],
    });
    const ypDomain = target?.Community?.Domain;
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
