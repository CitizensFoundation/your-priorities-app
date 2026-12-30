import type { Database } from "../models/types.js";
import { type Args, positiveInt, runReport } from "./command.js";
import { inputRows, linkTo } from "./csvInput.js";
import { recountCommunity } from "./recountCommunity.js";
export async function recountCommunitesFromUrl(
  db: Database,
  [source, base]: Args,
) {
  const ids = (await inputRows(source, 1)).map(([value]) =>
    positiveInt(value, "community ID"),
  );
  const links = [];
  for (const id of new Set(ids)) {
    await recountCommunity(db, [String(id)]);
    links.push(linkTo(base, "community", id));
  }
  return links;
}
if (import.meta.main) await runReport(recountCommunitesFromUrl);
