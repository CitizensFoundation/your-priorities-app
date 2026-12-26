import type { Database } from "../../models/types.js";
import { type Args, argument, CommandError, runReport } from "../command.js";
import { applyRows, managedCommunity } from "./admin.js";
import { linkTo } from "../csvInput.js";
export async function setAdminsFromURL(
  db: Database,
  [actor, source, base]: Args,
) {
  return applyRows(db, actor, source, 2, async (scope, [value, address]) => {
    const { transaction } = scope;
    const community = await managedCommunity(scope, value);
    const admin = await db.User.findOne({
      where: { email: argument(address, "admin email") },
      attributes: ["id"],
      transaction,
    });
    if (!admin) throw new CommandError("Requested administrator not found");
    const groups = await db.Group.findAll({
      where: { community_id: community.id },
      attributes: ["id"],
      transaction,
      order: [["id", "asc"]],
      lock: true,
    });
    await community.addCommunityAdmin(admin.id, { transaction });
    for (const group of groups)
      await group.addGroupAdmin(admin.id, { transaction });
    return linkTo(base, "community", community.id);
  });
}
if (import.meta.main) await runReport(setAdminsFromURL);
