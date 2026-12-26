import type { Database } from "../models/types.js";
import { type Args, CommandError, positiveInt, runCommand } from "./command.js";

export async function addUserToOrganization(
  db: Database,
  [user, organization]: Args,
) {
  const id = positiveInt(organization, "organization ID");
  const userId = positiveInt(user, "user ID");
  return db.sequelize.transaction(async (transaction) => {
    const target = await db.Organization.findByPk(id, {
      attributes: ["id"],
      transaction,
      lock: true,
    });
    if (!target) throw new CommandError("Organization not found");
    if (!(await db.User.findByPk(userId, { attributes: ["id"], transaction })))
      throw new CommandError("User not found");
    if (await target.hasOrganizationUser(userId, { transaction })) return 0;
    await target.addOrganizationUser(userId, { transaction });
    return 1;
  });
}
if (import.meta.main) await runCommand(addUserToOrganization);
