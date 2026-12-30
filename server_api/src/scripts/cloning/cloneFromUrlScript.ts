import type { Database } from "../../models/types.js";
import {
  type Args,
  argument,
  positiveInt,
  CommandError,
  runReport,
} from "../command.js";
import { inputRows } from "../csvInput.js";
export async function cloneFromUrlScript(
  db: Database,
  [value, domain, source]: Args,
) {
  const id = positiveInt(value, "community ID"),
    domainId = positiveInt(domain, "domain ID");
  const rows = await inputRows(source, 1, false);
  const { duplicateCommunity } =
    await import("../../utils/copy/communities.js");
  return db.sequelize.transaction(async (transaction) => {
    const target = await db.Domain.findByPk(domainId, {
      attributes: ["id", "domain_name"],
      transaction,
    });
    if (!target) throw new CommandError("Destination domain not found");
    const links = [];
    for (const [label] of rows) {
      const name = argument(label, "demo name");
      const hostname =
        "demo-no-planet-b-" + name.toLowerCase().replace(/ +/g, "-");
      if (
        await db.Community.findOne({
          attributes: ["id"],
          where: { domain_id: domainId, hostname },
          transaction,
        })
      )
        throw new CommandError("Demo hostname already exists");
      const copy = await duplicateCommunity(
        {
          transaction,
          domainId,
          options: { copyGroups: true, copyPosts: true, copyPoints: true },
          communities: new Map(),
        },
        id,
      );
      await copy.update(
        { name: "DEMO: No Planet B - " + name, hostname },
        { transaction },
      );
      links.push("https://" + hostname + "." + target.domain_name);
    }
    return links;
  });
}
if (import.meta.main) await runReport(cloneFromUrlScript);
