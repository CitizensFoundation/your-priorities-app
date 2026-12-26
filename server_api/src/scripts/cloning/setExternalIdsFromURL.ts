import type { Database } from "../../models/types.js";
import { type Args, argument, runReport } from "../command.js";
import { applyRows, managedCommunity } from "./admin.js";
import { linkTo } from "../csvInput.js";
export async function setExternalIdsFromURL(
  db: Database,
  [actor, source, base]: Args,
) {
  return applyRows(db, actor, source, 2, async (scope, [value, external]) => {
    const community = await managedCommunity(scope, value);
    await community.update(
      {
        configuration: {
          ...community.configuration,
          externalId: argument(external, "external ID"),
        },
      },
      { transaction: scope.transaction },
    );
    return linkTo(base, "community", community.id);
  });
}
if (import.meta.main) await runReport(setExternalIdsFromURL);
