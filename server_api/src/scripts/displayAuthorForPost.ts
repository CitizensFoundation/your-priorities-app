import type { Database } from "../models/types.js";
import { type Args, positiveInt, CommandError, runReport } from "./command.js";

export async function displayAuthorForPost(db: Database, [value]: Args) {
  const post = await db.Post.findByPk(positiveInt(value, "post ID"), {
    attributes: ["id"],
    include: [
      { model: db.User, attributes: ["name", "email"], required: true },
    ],
  });
  if (!post?.User) throw new CommandError("Post or author not found");
  return { name: post.User.name, email: post.User.email };
}
if (import.meta.main) await runReport(displayAuthorForPost);
