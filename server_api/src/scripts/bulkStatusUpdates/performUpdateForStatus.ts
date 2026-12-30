import type { Database } from "../../models/types.js";
import {
  type Args,
  argument,
  integer,
  positiveInt,
  runCommand,
} from "../command.js";
import { announce } from "./announce.js";

export async function performUpdateForStatus(
  db: Database,
  [update, author, statuses, ids]: Args,
) {
  return announce(
    db,
    positiveInt(update, "bulk update ID"),
    positiveInt(author, "author ID"),
    {
      statuses: argument(statuses, "status list")
        .split(",")
        .map((item) => integer(item.trim(), "status")),
      extraPostIds: ids
        ?.split(",")
        .map((item) => positiveInt(item.trim(), "post ID")),
    },
  );
}
if (import.meta.main) await runCommand(performUpdateForStatus);
