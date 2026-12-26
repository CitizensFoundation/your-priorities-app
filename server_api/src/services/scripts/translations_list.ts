import type { Database } from "../../models/types.js";
import { type Args, argument, runReport } from "../../scripts/command.js";
import { col, fn, Op, where } from "sequelize";
export async function listTranslations(db: Database, [search]: Args) {
  const text = argument(search, "search text");
  return db.AcTranslationCache.findAll({
    attributes: ["index_key", "content"],
    where: where(fn("strpos", col("content"), text), { [Op.gt]: 0 }),
    order: [["id", "asc"]],
  });
}
if (import.meta.main) await runReport(listTranslations);
