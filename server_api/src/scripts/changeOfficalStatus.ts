import type { Database } from "../models/types.js";
import {
  type Args,
  CommandError,
  positiveInt,
  integer,
  runCommand,
} from "./command.js";

export async function changeOfficalStatus(db: Database, [value, input]: Args) {
  const id = positiveInt(value, "Post ID");
  const official_status = integer(input, "official status");
  const [changed] = await db.Post.update(
    { official_status },
    { where: { id } },
  );
  if (!changed) throw new CommandError("Post not found");
  return changed;
}
if (import.meta.main) await runCommand(changeOfficalStatus);
