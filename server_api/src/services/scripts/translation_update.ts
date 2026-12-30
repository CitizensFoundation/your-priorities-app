import type { Database } from "../../models/types.js";
import {
  type Args,
  argument,
  CommandError,
  runCommand,
} from "../../scripts/command.js";

export async function updateTranslation(db: Database, [value, content]: Args) {
  const index_key = argument(value, "translation key");
  if (content === undefined) throw new CommandError("Missing translation");
  const [changed] = await db.AcTranslationCache.update(
    { content },
    { where: { index_key } },
  );
  if (!changed) throw new CommandError("Translation not found");
  return changed;
}
if (import.meta.main) await runCommand(updateTranslation);
