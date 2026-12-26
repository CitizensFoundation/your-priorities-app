import type { Database } from "../../models/types.js";
import { type Args, argument, runReport } from "../command.js";
import { applyRows, managedCommunity } from "./admin.js";
import { linkTo } from "../csvInput.js";
export async function clearUsersForCommunitiesFromUrl(
  db: Database,
  [actor, mode, source, base]: Args,
) {
  argument(mode, "operation");
  return applyRows(db, actor, source, 1, async (scope, [value]) => {
    const community = await managedCommunity(scope, value);
    // Despite its name this command only changes the displayed counter.
    await community.update(
      { counter_users: 1 },
      { transaction: scope.transaction },
    );
    return linkTo(base, "community", community.id);
  });
}
if (import.meta.main) await runReport(clearUsersForCommunitiesFromUrl);
