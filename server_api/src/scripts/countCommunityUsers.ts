import type { Database } from "../models/types.js";
import { type Args, positiveInt, runReport } from "./command.js";
import { inGroup, inPost, inPoint } from "./reports/scope.js";
export async function countCommunityUsers(db: Database, [id, option]: Args) {
  const scope = { communityId: positiveInt(id, "community ID") };
  const users = new Set<number>();
  let actions = 0;
  function count(rows: { user_id: number | null }[]) {
    for (const row of rows) {
      actions++;
      if (row.user_id !== null) users.add(row.user_id);
    }
  }
  count(
    await db.Rating.findAll({
      attributes: ["user_id"],
      include: [inPost(db, scope)],
    }),
  );
  count(
    await db.Endorsement.findAll({
      attributes: ["user_id"],
      include: [inPost(db, scope)],
    }),
  );
  count(
    await db.PointQuality.findAll({
      attributes: ["user_id"],
      include: [inPoint(db, scope)],
    }),
  );
  count(
    await db.Point.findAll({
      attributes: ["user_id"],
      include: [inPost(db, scope)],
    }),
  );
  count(
    await db.Post.findAll({
      attributes: ["user_id"],
      include: [inGroup(db, scope)],
    }),
  );
  return {
    actions,
    users: users.size,
    ...(option === "--include-identifiers" && { ids: [...users] }),
  };
}
if (import.meta.main) await runReport(countCommunityUsers);
