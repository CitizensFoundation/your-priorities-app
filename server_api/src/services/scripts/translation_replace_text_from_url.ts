import type { Database } from "../../models/types.js";
import {
  type Args,
  argument,
  positiveInt,
  runCommand,
} from "../../scripts/command.js";
import { withStableContent } from "../../scripts/contentSelection.js";
import { inputRows } from "../../scripts/csvInput.js";
const types = new Set([
  "communityName",
  "communityContent",
  "groupName",
  "groupContent",
  "postName",
  "postContent",
]);
export async function replaceTranslationText(
  db: Database,
  [community, localeName, source]: Args,
) {
  const id = positiveInt(community, "community ID");
  const replacements = (await inputRows(source, 2, false)).map(
    ([find, replace]) => [argument(find, "search text"), replace] as const,
  );
  const { locale, sourceTexts } =
    await import("../models/translation/editor.js");
  const language = locale(localeName);
  return withStableContent(db, async (transaction) => {
    const { items } = await sourceTexts(
      { kind: "community", id },
      language,
      transaction,
    );
    const keys = items.flatMap((item) =>
      item.indexKey && types.has(item.textType) ? [item.indexKey] : [],
    );
    let changed = 0;
    for (let i = 0; i < keys.length; i += 500) {
      const rows = await db.AcTranslationCache.findAll({
        where: { index_key: keys.slice(i, i + 500) },
        transaction,
        lock: true,
        order: [["id", "asc"]],
      });
      for (const row of rows) {
        let content = row.content;
        for (const [find, replacement] of replacements)
          content = content.split(find).join(replacement);
        if (content === row.content) continue;
        await row.update({ content }, { transaction });
        changed++;
      }
    }
    return changed;
  });
}
if (import.meta.main) await runCommand(replaceTranslationText);
