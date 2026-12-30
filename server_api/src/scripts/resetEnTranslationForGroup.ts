import type { Database } from "../models/types.js";
import { type Args, positiveInt, runCommand } from "./command.js";

export async function resetEnTranslationForGroup(db: Database, [value]: Args) {
  const group_id = positiveInt(value, "group ID");
  return db.sequelize.transaction(async (transaction) => {
    const [posts] = await db.Post.update(
      { language: null },
      { where: { group_id, language: ["en", "sv"] }, transaction },
    );
    const [points] = await db.Point.update(
      { language: null },
      { where: { group_id, language: "en" }, transaction },
    );
    return { posts, points };
  });
}
if (import.meta.main) await runCommand(resetEnTranslationForGroup);
