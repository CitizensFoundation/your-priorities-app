import type { Database } from "../../models/types.js";
import { type Args, runReport } from "../command.js";
import { linkedCopies } from "./linkedCopies.js";
export async function deepCloneSerbianWBFromUrlScriptAndCreateLinks(
  db: Database,
  [domain, admin, source, base]: Args,
) {
  return linkedCopies(db, {
    domain,
    admin,
    source,
    base,
    language: "sr",
    mode: "linked",
  });
}
if (import.meta.main)
  await runReport(deepCloneSerbianWBFromUrlScriptAndCreateLinks);
