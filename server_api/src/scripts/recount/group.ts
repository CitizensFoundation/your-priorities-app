import type { Database } from "../../models/types.js";
import {
  lockGroupDiscussions,
  withStableContent,
} from "../contentSelection.js";

// The maintenance reports count memberships. Ad hoc contributors are counted
// separately by the API's community recount.
export async function updateGroupCounts(
  db: Database,
  group_id: number,
  updateUsers: boolean,
) {
  const { groupContentCounts, refreshPost, refreshPoint } =
    await import("../../utils/contentCounters.js");

  return withStableContent(db, async (transaction) => {
    const { posts, points, group } = await lockGroupDiscussions(
      db,
      group_id,
      transaction,
      "recount",
    );
    for (const post of posts) await refreshPost(post.id, transaction);
    for (const point of points) {
      await refreshPoint(point.id, transaction);
      const counter_revisions = await db.PointRevision.count({
        where: { point_id: point.id },
        transaction,
      });
      await point.update({ counter_revisions }, { transaction });
    }
    // Debate totals exclude news and comments. Use the collection counts
    // shared with moves, copies and content removal.
    const fields = {
      ...(await groupContentCounts(group, transaction)),
      ...(updateUsers && {
        counter_users: await group.countGroupUsers({ transaction }),
      }),
    };
    await group.update(fields, { transaction });
    return fields;
  });
}
