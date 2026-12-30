import type { Database } from "../models/types.js";
import {
  type Args,
  argument,
  CommandError,
  positiveInt,
  runCommand,
} from "./command.js";

export async function setDomainAdmin(db: Database, [email, domain]: Args) {
  const id = positiveInt(domain, "domain ID");
  return db.sequelize.transaction(async (transaction) => {
    const user = await db.User.findOne({
      where: { email: argument(email, "user email") },
      attributes: ["id"],
      transaction,
    });
    if (!user) throw new CommandError("User not found");
    const target = await db.Domain.findByPk(id, {
      attributes: ["id"],
      transaction,
      lock: true,
    });
    if (!target) throw new CommandError("Domain not found");
    if (await target.hasDomainAdmin(user.id, { transaction })) return 0;
    await target.addDomainAdmin(user.id, { transaction });
    return 1;
  });
}
if (import.meta.main) await runCommand(setDomainAdmin);
