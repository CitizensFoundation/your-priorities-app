import type { Database } from "../../models/types.js";
import { type Args, runReport } from "../command.js";
import { linkedCopies } from "./linkedCopies.js";
export async function deepCloneWBFromUrlScriptAndCreateLinks(
  db: Database,
  [domain, admin, source, base]: Args,
) {
  return linkedCopies(db, {
    domain,
    admin,
    source,
    base,
    language: "ru",
    mode: "linked",
  });
}
if (import.meta.main) await runReport(deepCloneWBFromUrlScriptAndCreateLinks);
