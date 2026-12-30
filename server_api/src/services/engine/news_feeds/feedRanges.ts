import type { Transaction } from "sequelize";
import models from "../../../models/index.cjs";
import { directNotification, type Scope } from "./news_feeds_utils.js";

const collections = ["group_id", "community_id", "domain_id"] as const;

// A range may not exist yet when a discussion arrives. Readers can save
// concurrently, but a move must wait for those saves before invalidating.
// Sort the actual lock keys so overlapping multi-destination batches agree.
export async function lockFeedRanges(
  scopes: Iterable<Scope>,
  operation: "save" | "move",
  transaction: Transaction,
) {
  const keys = new Set<string>();
  for (const scope of scopes)
    for (const key of collections)
      if (scope[key]) keys.add("yp:feed:" + key + ":" + scope[key]);
  if (!keys.size) return;
  const lock =
    operation === "move"
      ? "pg_advisory_xact_lock"
      : "pg_advisory_xact_lock_shared";
  // Use a separate statement so the subsequent READ COMMITTED query
  // sees changes made by a transaction we had to wait for.
  await models.sequelize.query(
    `SELECT ${lock}(key) FROM (
       SELECT DISTINCT hashtextextended(name, 0) AS key
         FROM unnest($1::text[]) AS feeds(name) ORDER BY key
     ) ordered_keys`,
    { bind: [[...keys]], transaction },
  );
}

// A saved page only searches for candidates newer than its interval.
// Group visibility can also change the community and domain feeds.
// Separate joins let PostgreSQL match each collection by ID, preserving
// gaps between incoming activity timestamps without a scan for every post.
const affectedCollections = {
  post_id: collections,
  group_id: ["community_id", "domain_id"],
  community_id: ["domain_id"],
} as const;

export async function updateMovedFeeds(
  source: keyof typeof affectedCollections,
  activityIds: number[],
  destinations: Iterable<Scope>,
  transaction: Transaction,
  recovered: number[] = [],
) {
  await lockFeedRanges(destinations, "move", transaction);
  // Repairing a group key can also make an event visible in a group
  // or community that did not itself change. Reopen only those intervals.
  const affected: readonly (typeof collections)[number][] =
    affectedCollections[source];
  // Round each incoming time once. Test overlap with its full millisecond
  // so both indexed range columns remain usable, even for older ranges.
  const matches = (recovered.length ? collections : affected)
    .map(
      (key) => `
    SELECT r.id FROM ac_news_feed_processed_ranges r JOIN incoming a USING (${key})
     WHERE NOT r.deleted AND r.status = 'active'
       ${affected.includes(key) ? "" : "AND a.id = ANY($recovered)"}
       AND r.latest_activity_at >= a.created_at
       AND r.oldest_activity_at < a.created_at + interval '1 millisecond'`,
    )
    .join(" UNION ALL ");

  // Use the exact activities the move updated. A stale collection key
  // can still point here even when a different group owns the discussion.
  // Direct notifications travel with the activity. Recommendations stay
  // in the collection for which they were selected.
  // Disjoint moves can still affect the same parent feeds. Lock each
  // matching interval once, in ID order, at the end of the batch.
  await models.sequelize.query(
    `WITH incoming AS (
       SELECT id, group_id, community_id, domain_id,
              date_trunc('milliseconds', created_at) AS created_at
         FROM ac_activities WHERE id = ANY($activityIds) AND NOT deleted
     ), moved_notifications AS (
       UPDATE ac_news_feed_items item
          SET group_id = a.group_id, community_id = a.community_id,
              domain_id = a.domain_id, updated_at = NOW()
         FROM incoming a
        WHERE item.ac_activity_id = a.id AND item.type = $notification AND NOT item.deleted
     ), affected AS (
       SELECT id FROM ac_news_feed_processed_ranges
        WHERE id IN (${matches}) ORDER BY id FOR NO KEY UPDATE
     )
     UPDATE ac_news_feed_processed_ranges r
        SET deleted = true, updated_at = NOW()
       FROM affected WHERE r.id = affected.id`,
    {
      bind: {
        activityIds,
        notification: directNotification,
        recovered,
      },
      transaction,
    },
  );
}
