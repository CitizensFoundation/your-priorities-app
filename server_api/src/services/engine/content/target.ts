import { Op, type Transaction, type WhereOptions } from "sequelize";
import type { Attributes } from "../../../models/attributes.js";
import models from "../../../models/index.cjs";
import {
  ContentChanged,
  discussionLinks,
} from "../../../utils/contentSelection.js";
import type { AnonymizationJob, DeletionJob } from "../../workers/jobTypes.js";
import { hiddenPointGroup } from "../notifications/deliveryFilter.js";

export type ContentJob = AnonymizationJob | DeletionJob;
export type Scope = "Post" | "Group" | "Community";
export function targetId(value: number | string | undefined, name: string) {
  if (typeof value === "string" && !/^\d+$/.test(value))
    throw new Error("Invalid " + name);
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid " + name);
  return id;
}

type PointScope = NonNullable<WhereOptions<Attributes["Point"]>>;

/** Hold every point before touching its votes, revisions or activities.
 * A collection can contain both post replies and standalone news. */
export async function lockContentPoints(
  where: PointScope,
  transaction: Transaction,
  includeUnpublished = false,
) {
  const Point = includeUnpublished ? models.Point.unscoped() : models.Point;
  return Point.findAll({
    where,
    attributes: ["id", "post_id"],
    order: [["id", "asc"]],
    lock: transaction.LOCK.UPDATE,
    raw: true,
    transaction,
  });
}

export interface GroupSelection<T> {
  ids: number[];
  lock(): Promise<T>;
}

export function selectGroup(id: number, transaction: Transaction) {
  return {
    ids: [id],
    // Removal can hide the group before the worker starts.
    lock: () =>
      models.Group.unscoped().findByPk(id, {
        attributes: [
          "id",
          "community_id",
          "in_group_folder_id",
          "is_group_folder",
          "deleted",
        ],
        lock: transaction.LOCK.NO_KEY_UPDATE,
        transaction,
        rejectOnEmpty: true,
      }),
  };
}

/** Callers have locked the selected posts. Finish locking their points
 * before the groups, then recheck both selections under those locks. */
export async function lockGroupPoints<T>(
  groups: GroupSelection<T>,
  transaction: Transaction,
  selection: {
    where: PointScope;
    includeUnpublished?: boolean;
    samePosts: () => Promise<boolean>;
  },
) {
  const { where, includeUnpublished } = selection;
  const points = await lockContentPoints(
    where,
    transaction,
    includeUnpublished,
  );
  const parent = await groups.lock();
  // The locked points cannot leave. Restart for arrivals instead of
  // taking more discussion locks behind the groups.
  const Point = includeUnpublished ? models.Point.unscoped() : models.Point;
  if (
    !(await selection.samePosts()) ||
    points.length !== (await Point.count({ where, transaction }))
  )
    throw new ContentChanged();
  return { points, parent };
}

// Older discussions and standalone news may lack a group key.
export function groupActivities(
  group_id: number[],
  post_id: number[],
  point_id: number[],
): NonNullable<WhereOptions<Attributes["AcActivity"]>> {
  return {
    [Op.or]: [
      { group_id },
      { group_id: null, [Op.or]: discussionLinks(post_id, point_id) },
    ],
  };
}

type CommunityLocation = Pick<
  Attributes["Point"],
  "community_id" | "post_id" | "group_id"
>;

// Community news and its replies share a placeholder group with other
// communities and domain news. Older items have no group at all.
export async function directCommunityContent(
  community_id: number,
  transaction?: Transaction,
): Promise<NonNullable<WhereOptions<CommunityLocation>>> {
  const shared = await models.Group.findAll({
    where: { name: hiddenPointGroup, community_id: null },
    attributes: ["id"],
    transaction,
  });
  return {
    community_id,
    post_id: null,
    [Op.or]: [{ group_id: null }, { group_id: shared.map(({ id }) => id) }],
  };
}

export async function targetContext(job: ContentJob, scope: Scope) {
  const postId = scope === "Post" ? targetId(job.postId, "postId") : undefined;
  const post = postId
    ? await models.Post.unscoped().findByPk(postId, {
        attributes: ["id", "name", "group_id"],
        rejectOnEmpty: true,
      })
    : undefined;
  const groupId =
    scope === "Community"
      ? undefined
      : (post?.group_id ?? targetId(job.groupId, "groupId"));
  const group = groupId
    ? await models.Group.unscoped().findByPk(groupId, {
        attributes: ["id", "name", "community_id"],
        rejectOnEmpty: true,
      })
    : undefined;
  const communityId =
    group?.community_id ?? targetId(job.communityId, "communityId");
  const community = await models.Community.unscoped().findByPk(communityId, {
    attributes: ["id", "name", "domain_id"],
    rejectOnEmpty: true,
  });
  const name =
    scope === "Post"
      ? (job.postName ?? post?.name)
      : scope === "Group"
        ? (job.groupName ?? group?.name)
        : (job.communityName ?? community.name);
  return {
    name,
    location: { postId, groupId, communityId, domainId: community.domain_id },
  };
}
