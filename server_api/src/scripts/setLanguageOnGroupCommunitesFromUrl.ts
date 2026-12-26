import type { Database } from "../models/types.js";
import { type Args, argument, positiveInt, runReport } from "./command.js";
import { inputRows, linkTo } from "./csvInput.js";
export async function setLanguageOnGroupCommunitesFromUrl(
  db: Database,
  [source, code, base]: Args,
) {
  const language = argument(code, "language");
  const ids = (await inputRows(source, 1, "optionalId")).map(([value]) =>
    positiveInt(value, "community ID"),
  );
  return db.sequelize.transaction(async (transaction) => {
    const groups = await db.Group.findAll({
      where: { community_id: ids },
      transaction,
      lock: { level: transaction.LOCK.UPDATE, of: db.Group },
      order: [["id", "asc"]],
      attributes: ["id", "language"],
      include: [{ model: db.Community, required: true, attributes: [] }],
    });
    const changed = groups
      .filter((group) => group.language !== language)
      .map((group) => group.id);
    if (changed.length)
      await db.Group.update(
        { language },
        { where: { id: changed }, transaction },
      );
    return changed.map((id) => linkTo(base, "group", id));
  });
}
if (import.meta.main) await runReport(setLanguageOnGroupCommunitesFromUrl);
