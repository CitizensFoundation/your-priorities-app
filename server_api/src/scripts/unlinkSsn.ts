import type { Database } from "../models/types.js";
import { type Args, argument, CommandError, runCommand } from "./command.js";

export async function unlinkSsn(db: Database, [identifier]: Args) {
  const ssn = argument(identifier, "identity number");
  await db.sequelize.transaction(async (transaction) => {
    const users = await db.User.findAll({
      where: { ssn },
      limit: 2,
      attributes: ["id", "ssn"],
      transaction,
      lock: true,
      logging: false,
    });
    if (users.length !== 1)
      throw new CommandError("Expected exactly one matching user");
    await users[0].update({ ssn: null }, { transaction, logging: false });
  });
}
if (import.meta.main) await runCommand(unlinkSsn);
