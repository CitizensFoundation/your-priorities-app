import type { Database } from "../../models/types.js";
import {
  type Args,
  CommandError,
  positiveInt,
  runCommand,
} from "../command.js";

export async function setUseNewVersion(db: Database, [domain, flag]: Args) {
  const id = positiveInt(domain, "domain ID");
  if (flag !== "true" && flag !== "false")
    throw new CommandError("Expected true or false");
  await db.sequelize.transaction(async (transaction) => {
    const target = await db.Domain.findByPk(id, {
      attributes: ["id", "configuration"],
      transaction,
      lock: true,
    });
    if (!target) throw new CommandError("Domain not found");
    await target.update(
      {
        configuration: {
          ...target.configuration,
          useNewVersion: flag === "true",
        },
      },
      { transaction },
    );
  });
}
if (import.meta.main) await runCommand(setUseNewVersion);
