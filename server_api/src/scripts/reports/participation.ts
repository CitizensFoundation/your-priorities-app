import { Op, type WhereAttributeHashValue } from "sequelize";
import type { Database } from "../../models/types.js";
import { type Scope, inPost, inPoint } from "./scope.js";

async function totals(
  kind: "vote" | "point",
  count: (filter: {
    value?: WhereAttributeHashValue<number>;
  }) => Promise<number>,
) {
  const total = await count({}),
    positive = await count({ value: kind === "vote" ? { [Op.gt]: 0 } : 1 }),
    negative = await count({ value: kind === "vote" ? { [Op.lt]: 0 } : -1 });
  return { total, positive, negative };
}
export async function participation(db: Database, scope: Scope) {
  const endorsements = await totals("vote", (where) =>
    db.Endorsement.count({ where, include: [inPost(db, scope)] }),
  );
  const points = await totals("point", (where) =>
    db.Point.count({ where, include: [inPost(db, scope)] }),
  );
  const pointQualities = await totals("vote", (where) =>
    db.PointQuality.count({ where, include: [inPoint(db, scope)] }),
  );
  return { ...scope, endorsements, points, pointQualities };
}
export function voterTotals(votes: number, voters: number) {
  return { votes, voters, average: voters ? Math.trunc(votes / voters) : 0 };
}
