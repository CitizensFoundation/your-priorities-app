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

// Check each activity independently. A notification can cover multiple
// discussions, and an old reply event may have no post key of its own.
export function notificationActivityAccess(
  models: ModelRegistry,
): NonNullable<WhereOptions<Attributes["AcActivity"]>> {
  const currentDiscussion = literal(`EXISTS (
    SELECT 1 FROM users viewer
    LEFT JOIN points reply ON reply.id = "AcActivities".point_id
    LEFT JOIN posts post ON post.id = COALESCE("AcActivities".post_id, reply.post_id)
    LEFT JOIN groups g ON g.id = COALESCE(post.group_id, reply.group_id, "AcActivities".group_id)
    LEFT JOIN communities c ON c.id = g.community_id
    WHERE viewer.id = "AcNotification".user_id
      AND ("AcActivities".point_id IS NULL OR
           (NOT reply.deleted AND reply.status = 'published'))
      AND ("AcActivities".post_id IS NULL OR reply.post_id IS NULL
           OR "AcActivities".post_id = reply.post_id)
      AND (COALESCE("AcActivities".post_id, reply.post_id) IS NULL
           OR (NOT post.deleted AND post.status = 'published' AND post.group_id IS NOT NULL))
      AND (reply.group_id IS NULL OR reply.group_id = g.id)
      AND ("AcActivities".group_id IS NULL OR "AcActivities".group_id = g.id)
      AND ("AcActivities".community_id IS NULL OR g.community_id IS NULL
           OR "AcActivities".community_id = c.id)
      AND (
        ${subscriberAccess(models)}
        OR (post.id IS NULL AND (
          COALESCE(reply.group_id, "AcActivities".group_id) IS NULL
          OR (NOT g.deleted AND g.community_id IS NULL AND g.name = '${hiddenPointGroup}')
        ))
      )
  )`);
  // Invitations and account notices need no discussion membership.
  return { [Op.or]: [{ post_id: null, point_id: null }, currentDiscussion] };
}
