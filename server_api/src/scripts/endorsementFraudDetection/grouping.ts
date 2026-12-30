import type { Database } from "../../models/types.js";
import type { Endorsement } from "../../models/instances.js";
import { csvRow } from "../../utils/csv.js";
import { positiveInt } from "../command.js";
import { inGroup } from "../reports/scope.js";

export function postScope(db: Database, community: string, group?: string) {
  const communityId = positiveInt(community, "community ID");
  const filter = {
    ...inGroup(db, { communityId }),
    ...(group !== undefined && {
      where: { id: positiveInt(group, "group ID") },
    }),
  };
  return {
    model: db.Post,
    attributes: ["id", "name"] as const,
    required: true,
    include: [filter],
  };
}

export function duplicateKey(
  row: Pick<Endorsement, "ip_address" | "post_id" | "user_agent">,
) {
  return [row.ip_address, row.post_id, row.user_agent];
}

export function buckets<T>(items: T[], key: (item: T) => unknown[]) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const label = JSON.stringify(key(item));
    const group = groups.get(label);
    if (group) group.push(item);
    else groups.set(label, [item]);
  }
  return [...groups.values()].sort((a, b) => b.length - a.length);
}

export function section<T>(
  title: string,
  rows: T[],
  key: (item: T) => unknown[],
  detail: (item: T) => unknown[],
  width: number,
  min = 1,
  max = Infinity,
) {
  const heading = (text: string) =>
    csvRow([text, ...Array(width - 1).fill("")]);
  const lines = [heading(title)];
  for (const group of buckets(rows, key).slice(0, max)) {
    if (group.length < min) break;
    lines.push(heading(key(group[0]).join(":") + " (" + group.length + ")"));
    for (const item of group) lines.push(csvRow(detail(item)));
  }
  return lines.join("");
}
