import type { Database } from "../../models/types.js";
import {
  type Args,
  positiveInt,
  CommandError,
  runCommand,
} from "../../scripts/command.js";

export async function clearLanguage(db: Database, [kind, value]: Args) {
  const id = positiveInt(value, "object ID");
  const fields = { language: null },
    options = { where: { id } };
  switch (kind) {
    case "point":
      return (await db.Point.update(fields, options))[0];
    case "post":
      return (await db.Post.update(fields, options))[0];
    case "group":
      return (await db.Group.update(fields, options))[0];
    case "community":
      return (await db.Community.update(fields, options))[0];
    case "domain":
      return (await db.Domain.update(fields, options))[0];
    default:
      throw new CommandError("Unknown language source type");
  }
}
if (import.meta.main) await runCommand(clearLanguage);
