import {
  literal,
  Op,
  QueryTypes,
  type Transaction,
  type WhereOptions,
} from "sequelize";
import type { Attributes } from "../models/attributes.js";
import type { Database, ModelRegistry } from "../models/types.js";
import { hiddenPointGroup } from "../services/engine/notifications/deliveryFilter.js";

export function communityGroupAccess({ Group }: ModelRegistry) {
  return [Group.ACCESS_PUBLIC, Group.ACCESS_OPEN_TO_COMMUNITY];
}

/** Used with the current group g, its community c and the recipient viewer.
 * Keep membership in the same query as the discussion so a move or a
 * revocation cannot make a previously authorized activity disclose new text.
 * Only model constants are interpolated. Recipient and collection IDs
 * come from joined rows or query bindings. */
function subscriberAccess(models: ModelRegistry) {
  const open = `g.access IN (${communityGroupAccess(models).join(", ")})`;
  return `(
    NOT g.deleted AND NOT c.deleted AND c.id = g.community_id
    AND NOT viewer.deleted AND viewer.status = 'active'
    AND (
      (${open} AND c.access = ${models.Community.ACCESS_PUBLIC})
      OR (
        viewer.profile_data->'isAnonymousUser' IS DISTINCT FROM 'true'::jsonb
        AND (
          EXISTS (SELECT 1 FROM "GroupUser" gu
                  WHERE gu.group_id = g.id AND gu.user_id = viewer.id)
          OR CASE WHEN ${open} THEN
            EXISTS (SELECT 1 FROM "CommunityUser" cu
                    WHERE cu.community_id = c.id AND cu.user_id = viewer.id)
            OR EXISTS (SELECT 1 FROM "CommunityAdmin" ca
                       WHERE ca.community_id = c.id AND ca.user_id = viewer.id)
          ELSE
            EXISTS (SELECT 1 FROM "GroupAdmin" ga
                    WHERE ga.group_id = g.id AND ga.user_id = viewer.id)
          END
        )
      )
    )
  )`;
}

/** A community subscription alone confers no access to a closed or secret
 * group. Batch the membership checks across all selected subscribers. */
export async function groupSubscriberIds(
  models: Database,
  groupId: number,
  communityId: number,
  ids: number[],
  transaction?: Transaction,
) {
  if (!ids.length) return new Set<number>();
  const subscribers = await models.sequelize.query<{ id: number }>(
    `SELECT viewer.id FROM users viewer
     JOIN groups g ON g.id = $groupId
     JOIN communities c ON c.id = $communityId
     WHERE viewer.id = ANY($ids) AND ${subscriberAccess(models)}`,
    {
      bind: { ids, groupId, communityId },
      type: QueryTypes.SELECT,
      transaction,
    },
  );
  return new Set(subscribers.map(({ id }) => id));
}

// A report is assigned to group and community administrators. Check the
// current edit grants, including ownership, even if the target is public.
// A standalone point must not inherit an unrelated post or group from
// the activity. Its own group may be null for older community news.
// The shared news placeholder cannot grant rights over other communities.
const reviewerAccess = `(
  NOT viewer.deleted AND viewer.status = 'active'
  AND viewer.profile_data->'isAnonymousUser' IS DISTINCT FROM 'true'::jsonb
  AND NOT c.deleted AND (g.id IS NULL OR NOT g.deleted)
  AND (reply.id IS NULL OR reply.post_id IS NOT NULL
       OR (post.id IS NULL AND reply.group_id IS NOT DISTINCT FROM g.id))
  AND (
    c.user_id = viewer.id
    OR EXISTS (SELECT 1 FROM "CommunityAdmin" ca
               WHERE ca.community_id = c.id AND ca.user_id = viewer.id)
    OR (g.community_id = c.id AND (
      g.user_id = viewer.id
      OR EXISTS (SELECT 1 FROM "GroupAdmin" ga
                 WHERE ga.group_id = g.id AND ga.user_id = viewer.id)
    ))
  )
)`;

// Check each activity independently. A notification can cover multiple
// discussions, and an old reply event may have no post key of its own.
export function notificationActivityAccess(
  models: ModelRegistry,
): NonNullable<WhereOptions<Attributes["AcActivity"]>> {
  const report = `"AcNotification".type = 'notification.report.content'`;
  const directNews = `post.id IS NULL AND (
    COALESCE(reply.group_id, "AcActivities".group_id) IS NULL
    OR (NOT g.deleted AND g.community_id IS NULL AND g.name = '${hiddenPointGroup}')
  )`;
  const currentDiscussion = literal(`EXISTS (
    SELECT 1 FROM users viewer
    LEFT JOIN points reply ON reply.id = "AcActivities".point_id
    LEFT JOIN posts post ON post.id = COALESCE("AcActivities".post_id, reply.post_id)
    LEFT JOIN groups g ON g.id = COALESCE(post.group_id, reply.group_id, "AcActivities".group_id)
    LEFT JOIN communities c ON c.id = CASE WHEN ${directNews}
      THEN reply.community_id ELSE g.community_id END
    WHERE viewer.id = "AcNotification".user_id
      AND ("AcActivities".point_id IS NULL OR NOT reply.deleted)
      AND ("AcActivities".post_id IS NULL OR reply.post_id IS NULL
           OR "AcActivities".post_id = reply.post_id)
      AND (COALESCE("AcActivities".post_id, reply.post_id) IS NULL
           OR (NOT post.deleted AND post.group_id IS NOT NULL))
      AND (reply.group_id IS NULL OR reply.group_id = g.id)
      AND ("AcActivities".group_id IS NULL OR "AcActivities".group_id = g.id)
      AND ("AcActivities".community_id IS NULL OR "AcActivities".community_id = c.id
           OR (g.community_id IS NULL AND NOT (${report})))
      AND CASE WHEN ${report} THEN
        ${reviewerAccess}
      ELSE
        (reply.id IS NULL OR reply.status = 'published')
        AND (post.id IS NULL OR post.status = 'published')
        AND (${subscriberAccess(models)} OR (${directNews}))
      END
  )`);
  // Invitations and account notices need no discussion membership.
  return {
    [Op.or]: [
      { post_id: null, point_id: null, [Op.and]: literal(`NOT (${report})`) },
      currentDiscussion,
    ],
  };
}
