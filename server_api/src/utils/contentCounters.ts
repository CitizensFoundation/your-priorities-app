import {
  ContentChanged,
  ordinaryGroup,
  replyGroup,
  withStableContent,
} from "./contentSelection.js";
import type { Attributes } from "../models/attributes.js";
import type { Editable } from "../models/queries.js";
import type { Community, Group, Post } from "../models/instances.js";
import { literal, Op, type Transaction, type WhereOptions } from "sequelize";
import models from "../models/index.cjs";
import type { DbId } from "../models/methods.js";

export async function refreshRating(
  post: Editable<Post, "id" | "public_data">,
  index: number,
  transaction: Transaction,
) {
  const where = { post_id: post.id, type_index: index };
  // Count only active rows. A prior rating of zero is still a vote.
  const count = await models.Rating.count({ where, transaction });
  const sum = count
    ? Number(await models.Rating.sum("value", { where, transaction }))
    : 0;
  const totals = { count, sum, averageRating: count ? sum / count : null };
  post.public_data = {
    ...post.public_data,
    ratings: { ...post.public_data?.ratings, [index]: totals },
  };
  await post.save({ transaction });
}

export async function refreshPost(post_id: DbId, transaction?: Transaction) {
  const counter_endorsements_up = await models.Endorsement.count({
    where: { post_id, value: { [Op.gt]: 0 } },
    transaction,
  });
  const counter_endorsements_down = await models.Endorsement.count({
    where: { post_id, value: { [Op.lt]: 0 } },
    transaction,
  });
  const counter_points = await models.Point.count({
    where: { post_id, value: { [Op.in]: [-1, 1] } },
    transaction,
  });
  await models.Post.update(
    { counter_points, counter_endorsements_up, counter_endorsements_down },
    { where: { id: post_id }, transaction },
  );
}

export async function refreshPoint(point_id: DbId, transaction?: Transaction) {
  const counter_quality_up = await models.PointQuality.count({
    where: { point_id, value: { [Op.gt]: 0 } },
    transaction,
  });
  const counter_quality_down = await models.PointQuality.count({
    where: { point_id, value: { [Op.lt]: 0 } },
    transaction,
  });
  await models.Point.update(
    { counter_quality_up, counter_quality_down },
    { where: { id: point_id }, transaction },
  );
}

// Copy and moderation flows count unique contributors. The deletion worker
// tracks remaining memberships instead, which can include inactive readers.
export async function contributors(group_id: DbId, transaction?: Transaction) {
  const post = {
    model: models.Post,
    attributes: [],
    where: { group_id },
    required: true,
  };
  const common = {
    attributes: ["user_id"] as const,
    transaction,
    raw: true as const,
  };
  const rows = [
    await models.Post.findAll({ ...common, where: { group_id } }),
    await models.Point.findAll({ ...common, include: [post] }),
    await models.Endorsement.findAll({ ...common, include: [post] }),
    await models.Rating.findAll({ ...common, include: [post] }),
    await models.PointQuality.findAll({
      ...common,
      include: [
        {
          model: models.Point,
          attributes: [],
          required: true,
          include: [post],
        },
      ],
    }),
  ];
  const users = new Set<number>();
  for (const items of rows)
    for (const { user_id } of items) if (user_id !== null) users.add(user_id);
  return [...users];
}

type PostScope = NonNullable<WhereOptions<Attributes["Post"]>>;

// Cleanup and recounts must agree on which submissions belong to a group.
// Older ideas predate the submittedBlocked flag and use the group's setting.
export function groupPostSelection(
  groupIds: number[],
  blockedByDefault: number[],
): { posts: PostScope; pending: PostScope } {
  const live = { group_id: groupIds, deleted: false };
  const pending = {
    status: "blocked",
    content_type: models.Post.CONTENT_IDEA,
    status_changed_at: null,
    [Op.or]: [
      { data: { [Op.contains]: { submittedBlocked: true } } },
      { group_id: blockedByDefault },
    ],
  };
  return {
    pending: { ...live, ...pending },
    posts: {
      ...live,
      [Op.or]: [
        { status: "published" },
        { status: "blocked", content_type: models.Post.CONTENT_SURVEY },
        pending,
      ],
    },
  };
}

export async function groupContentCounts(
  group: Pick<Group, "id" | "configuration">,
  transaction?: Transaction,
) {
  const group_id = group.id;
  const { posts, pending } = groupPostSelection(
    [group_id],
    group.configuration?.allPostsBlockedByDefault === true ? [group_id] : [],
  );
  const counter_posts = await models.Post.unscoped().count({
    where: posts,
    transaction,
  });
  // Standalone news and comments count independently. Replies count only
  // while the parent is still published in this group.
  const published = await models.Point.count({
    where: {
      [Op.or]: [
        { group_id, post_id: null },
        {
          [Op.and]: [replyGroup(group_id), { "$Post.id$": { [Op.ne]: null } }],
        },
      ],
    },
    include: [
      {
        model: models.Post,
        where: { group_id },
        attributes: [],
        required: false,
      },
    ],
    transaction,
  });
  // The first revision records the submission status even if the point is
  // approved before the idea. A later edit cannot make a reply count here.
  const initial = await models.Point.unscoped().count({
    where: {
      ...replyGroup(group_id),
      deleted: false,
      value: 1,
    },
    include: [
      {
        model: models.Post.unscoped(),
        attributes: [],
        required: true,
        where: pending,
      },
      {
        model: models.PointRevision,
        attributes: [],
        required: true,
        where: {
          status: "blocked",
          id: {
            [Op.eq]: literal(`(
              SELECT r.id FROM point_revisions r
              WHERE r.point_id = "Point"."id" AND NOT r.deleted
              ORDER BY r.created_at, r.id LIMIT 1
            )`),
          },
        },
      },
    ],
    distinct: true,
    col: "post_id",
    transaction,
  });
  return { counter_posts, counter_points: published + initial };
}

export async function refreshGroup(group_id: DbId, transaction?: Transaction) {
  const group = await models.Group.findByPk(group_id, {
    attributes: ["id", "configuration"],
    transaction,
  });
  if (!group) throw new Error("Group not found");
  const counts = await groupContentCounts(group, transaction);
  const allUsers = await contributors(group_id, transaction);
  const userCount = allUsers.length;
  await group.update(
    {
      ...counts,
      counter_users: Math.max(userCount, 1),
    },
    { transaction },
  );
  return {
    postCount: counts.counter_posts,
    pointCount: counts.counter_points,
    userCount,
    allUsers,
  };
}

export async function lockRecountGroups(
  communityId: DbId,
  transaction: Transaction,
  selection?: { owners: ReadonlySet<number>; changed: Error },
) {
  // Match membership recounts. Lock the exact groups we will refresh in ID
  // order before locking the community or reading any contribution counts.
  const selected = selection ? [...selection.owners] : [];
  const groups = await models.Group.findAll({
    where: {
      community_id: communityId,
      ...(selected.length
        ? { [Op.or]: [ordinaryGroup, { id: selected }] }
        : ordinaryGroup),
    },
    attributes: ["id", "is_group_folder"],
    order: [["id", "asc"]],
    lock: transaction.LOCK.NO_KEY_UPDATE,
    transaction,
  });
  if (selection) {
    // A group can transfer while we wait on a parent, vote or sibling.
    // PostgreSQL rechecks community_id on the rows it locks.
    const locked = new Set(groups.map(({ id }) => id));
    if (selected.some((id) => !locked.has(id))) throw selection.changed;
  }
  return groups.filter((group) => !group.is_group_folder);
}

/** Call after locking the community. The locked ordinary groups cannot
 * leave, so a different count means a sibling arrived while we waited. */
export async function verifyRecountGroups(
  community_id: DbId,
  groups: readonly Pick<Group, "id">[],
  transaction: Transaction,
) {
  const current = await models.Group.count({
    where: { community_id, ...ordinaryGroup },
    transaction,
  });
  if (current !== groups.length) throw new ContentChanged();
}

export async function refreshCommunity(
  communityId: DbId,
  transaction?: Transaction,
  missingCommunityError?: Error,
): Promise<void> {
  if (!transaction)
    return withStableContent(models, (tx) =>
      refreshCommunity(communityId, tx, missingCommunityError),
    );
  const groups = await lockRecountGroups(communityId, transaction);
  const community = await models.Community.findByPk(communityId, {
    attributes: ["id", "configuration"],
    lock: transaction.LOCK.NO_KEY_UPDATE,
    transaction,
  });
  if (!community) {
    if (missingCommunityError) throw missingCommunityError;
    return;
  }
  await verifyRecountGroups(communityId, groups, transaction);
  await refreshCommunityGroups([{ community, groups }], transaction);
}

/** The caller holds the root community lock. Read each linked community
 * once per root, including when paths converge or form a cycle. Content-only
 * moves need neither the membership join nor a change to user totals. */
export async function refreshRecursiveCommunity(
  community: Editable<Community, "id">,
  transaction: Transaction,
  includeUsers = true,
) {
  const seen = new Set([community.id]);
  const users = new Set<number>();
  let pending = [community.id];
  let counter_groups = 0,
    counter_posts = 0,
    counter_points = 0;
  const members = {
    model: models.User,
    as: "GroupUsers" as const,
    required: false,
    attributes: ["id"] as const,
    through: { attributes: [] },
  };
  while (pending.length) {
    const groups = await models.Group.findAll({
      attributes: ["id", "configuration", "counter_posts", "counter_points"],
      where: { community_id: pending, ...ordinaryGroup },
      transaction,
      include: [
        { model: models.Community, required: true, attributes: [] },
        ...(includeUsers ? [members] : []),
      ],
    });
    pending = [];
    for (const group of groups) {
      const linked = group.configuration?.actAsLinkToCommunityId;
      if (linked) {
        const id = Number(linked);
        if (Number.isSafeInteger(id) && id > 0 && !seen.has(id)) {
          seen.add(id);
          pending.push(id);
        }
        continue;
      }
      counter_groups++;
      counter_posts += group.counter_posts ?? 0;
      counter_points += group.counter_points ?? 0;
      for (const user of group.GroupUsers ?? []) users.add(user.id);
    }
  }
  await community.update(
    {
      counter_posts,
      counter_points,
      ...(includeUsers && { counter_users: users.size, counter_groups }),
    },
    { transaction },
  );
}

/** Use the same ordinary groups the caller selected before locking the
 * communities. Refresh every child in a batch before following links between
 * its communities, so a destination never contributes its pre-move count. */
export async function refreshCommunityGroups(
  selections: readonly {
    community: Editable<Community, "id" | "configuration">;
    groups: readonly Pick<Group, "id">[];
  }[],
  transaction: Transaction,
) {
  const recursive = [];
  for (const { community, groups } of selections) {
    const users = new Set<number>();
    let counter_posts = 0,
      counter_points = 0;
    for (const group of groups) {
      const counts = await refreshGroup(group.id, transaction);
      counter_posts += counts.postCount;
      counter_points += counts.pointCount;
      for (const id of counts.allUsers) users.add(id);
    }
    if (community.configuration?.recalculateCountersRecursively)
      recursive.push(community);
    else
      await community.update(
        {
          counter_points,
          counter_posts,
          counter_users: Math.max(users.size, 1),
        },
        { transaction },
      );
  }
  for (const community of recursive)
    await refreshRecursiveCommunity(community, transaction);
}
