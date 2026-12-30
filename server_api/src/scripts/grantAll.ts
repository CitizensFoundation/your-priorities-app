import type { Database } from "../models/types.js";
import { type Args, argument, CommandError } from "./command.js";

// This operator command historically applies to every active collection,
// including private ones. Use setDomainAdmin for one domain.
export async function grantAll(
  db: Database,
  [email]: Args,
  role: "member" | "admin",
) {
  return db.sequelize.transaction(async (transaction) => {
    const user = await db.User.findOne({
      where: { email: argument(email, "user email") },
      attributes: ["id"],
      transaction,
      lock: true,
    });
    if (!user) throw new CommandError("User not found");
    const query = { attributes: ["id"] as const, transaction };
    const ids = (rows: { id: number }[]) => rows.map((row) => row.id);
    const domains = ids(await db.Domain.findAll(query));
    const organizations = ids(await db.Organization.findAll(query));
    const communities = ids(await db.Community.findAll(query));
    const groups = ids(await db.Group.findAll(query));
    if (role === "admin") {
      await user.addDomainAdmins(domains, { transaction });
      await user.addOrganizationAdmins(organizations, { transaction });
      await user.addCommunityAdmins(communities, { transaction });
      await user.addGroupAdmins(groups, { transaction });
    } else {
      await user.addDomainUsers(domains, { transaction });
      await user.addOrganizationUsers(organizations, { transaction });
      await user.addCommunityUsers(communities, { transaction });
      await user.addGroupUsers(groups, { transaction });
    }
    return {
      domains: domains.length,
      organizations: organizations.length,
      communities: communities.length,
      groups: groups.length,
    };
  });
}
