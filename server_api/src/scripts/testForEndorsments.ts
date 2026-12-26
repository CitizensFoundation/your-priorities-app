import type { Database } from "../models/types.js";
import {
  type Args,
  argument,
  positiveInt,
  CommandError,
  runReport,
} from "./command.js";

export async function testForEndorsments(db: Database, [email, id]: Args) {
  const user = await db.User.findOne({
    attributes: ["id"],
    where: { email: argument(email, "user email") },
  });
  if (!user) throw new CommandError("User not found");
  return db.Endorsement.findAll({
    where: {
      user_id: user.id,
      ...(id !== undefined && { post_id: positiveInt(id, "post ID") }),
    },
    attributes: ["id", "post_id", "value", "created_at", "status"],
    order: [["id", "asc"]],
  });
}
if (import.meta.main) await runReport(testForEndorsments);
