import type { Database } from "../../models/types.js";
import { type Args, runReport } from "../command.js";
import { linkedCopies } from "./linkedCopies.js";
export async function cloneWBSerbianFromUrlScriptAndCreateLinks(
  db: Database,
  [domain, admin, source, base]: Args,
) {
  return linkedCopies(db, {
    domain,
    admin,
    source,
    base,
    language: "sr",
    mode: "full",
  });
}
if (import.meta.main)
  await runReport(cloneWBSerbianFromUrlScriptAndCreateLinks);
