import type { Database } from "../models/types.js";
import {
  type Args,
  argument,
  CommandError,
  positiveInt,
  runCommand,
} from "./command.js";

export async function changeLanguage(db: Database, [kind, value, code]: Args) {
  const id = positiveInt(value, "content ID");
  const language = argument(code, "language");
  if (kind !== "post" && kind !== "point")
    throw new CommandError("Expected post or point");
  const [changed] =
    kind === "post"
      ? await db.Post.update({ language }, { where: { id } })
      : await db.Point.update({ language }, { where: { id } });
  if (!changed) throw new CommandError("Content not found");
  return changed;
}
if (import.meta.main) await runCommand(changeLanguage);
