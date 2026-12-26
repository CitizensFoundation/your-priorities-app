import type { Database } from "../models/types.js";
import { type Args, positiveInt, runCommand } from "./command.js";

export async function deleteCategory(db: Database, [category]: Args) {
  const id = positiveInt(category, "category ID");
  const [count] = await db.Category.update(
    { deleted: true },
    { where: { id } },
  );
  return count;
}
if (import.meta.main) await runCommand(deleteCategory);
