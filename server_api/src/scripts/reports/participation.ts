import type { Database } from "../../models/types.js";
import { type Scope, inPost, inPoint } from "./scope.js";

async function totals(count: (filter: { value?: number }) => Promise<number>) {
  const total = await count({}),
    positive = await count({ value: 1 }),
    negative = await count({ value: -1 });
  return { total, positive, negative };
}
export async function participation(db: Database, scope: Scope) {
  const endorsements = await totals((where) =>
    db.Endorsement.count({ where, include: [inPost(db, scope)] }),
  );
  const points = await totals((where) =>
    db.Point.count({ where, include: [inPost(db, scope)] }),
  );
  const pointQualities = await totals((where) =>
    db.PointQuality.count({ where, include: [inPoint(db, scope)] }),
  );
  return { ...scope, endorsements, points, pointQualities };
}
export function voterTotals(votes: number, voters: number) {
  return { votes, voters, average: voters ? Math.trunc(votes / voters) : 0 };
}
