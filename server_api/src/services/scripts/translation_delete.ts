import type { Database } from "../../models/types.js";
import {
  type Args,
  argument,
  CommandError,
  runCommand,
} from "../../scripts/command.js";

export async function deleteTranslation(db: Database, [value]: Args) {
  const index_key = argument(value, "translation key");
  const row = await db.AcTranslationCache.findOne({
    where: { index_key },
    order: [["id", "ASC"]],
    attributes: ["id"],
  });
  if (!row) throw new CommandError("Translation not found");
  await row.destroy();
}
if (import.meta.main) await runCommand(deleteTranslation);
