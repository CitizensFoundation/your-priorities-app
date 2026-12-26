import type { Database } from "../../models/types.js";
import { type Args, positiveInt, runText } from "../command.js";
import { csvRow } from "../../utils/csv.js";
export async function communityMapCsv(db: Database, [value]: Args) {
  const pending = [positiveInt(value, "community ID")];
  const visited = new Set<number>();
  const groups: { id: number; name: string; communityId: number }[] = [];
  const communities: string[] = [];
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const community = await db.Community.findByPk(id, {
      attributes: ["id", "name"],
    });
    if (!community) continue;
    communities.push(csvRow([id, community.name]));
    const children = await db.Group.findAll({
      where: { community_id: id },
      attributes: ["id", "name", "configuration"],
      order: [["id", "asc"]],
    });
    for (const group of children) {
      const linked = group.configuration?.actAsLinkToCommunityId;
      if (linked)
        pending.push(positiveInt(String(linked), "linked community ID"));
      else groups.push({ id: group.id, name: group.name, communityId: id });
    }
  }
  groups.sort((a, b) => a.id - b.id);
  return (
    "Groups\n" +
    groups.map((g) => csvRow([g.id, g.name, g.communityId])).join("") +
    communities.join("")
  );
}
if (import.meta.main) await runText(communityMapCsv);
