import { EmptyResultError, type Transaction } from "sequelize";
import type { ModelRegistry } from "./types.js";

type Totals = { counter_posts: number | null; counter_points: number | null };
type Change = { groupId: number; points: number; posts?: number };

function adjusted(row: Totals, changes: Change[]) {
  let posts = 0,
    points = 0;
  for (const change of changes) {
    posts += change.posts ?? 0;
    points += change.points;
  }
  return {
    ...(posts !== 0 && {
      counter_posts: Math.max(0, (row.counter_posts ?? 0) + posts),
    }),
    ...(points !== 0 && {
      counter_points: Math.max(0, (row.counter_points ?? 0) + points),
    }),
  };
}

/** Apply one community's changes after taking all discussion locks.
 * Manual announcements can span groups. Lock them in ID order before
 * updating shared folders, then use the current community and domain. */
export async function adjustContent(
  models: ModelRegistry,
  changes: Change[],
  transaction: Transaction,
) {
  const byGroup = Map.groupBy(changes, (change) => change.groupId);
  const options = { transaction, lock: transaction.LOCK.NO_KEY_UPDATE };
  const fields = ["id", "counter_posts", "counter_points"] as const;
  const groups = await models.Group.findAll({
    ...options,
    where: { id: [...byGroup.keys()] },
    attributes: [...fields, "in_group_folder_id", "community_id"],
    order: [["id", "asc"]],
  });
  if (!groups.length || groups.length !== byGroup.size)
    throw new EmptyResultError("Group not found");
  const communityId = groups[0].community_id;
  for (const group of groups) {
    const changesForGroup = byGroup.get(group.id);
    if (!changesForGroup || group.community_id !== communityId)
      throw new Error("Group selection changed while updating counters");
    await group.update(adjusted(group, changesForGroup), { transaction });
  }
  if (groups.some((group) => group.in_group_folder_id)) {
    const { parentFolders, refreshFolders } =
      await import("../utils/groupFolderCounters.js");
    await refreshFolders(parentFolders(groups), transaction, false);
  }
  if (!communityId) return;
  const community = await models.Community.findByPk(communityId, {
    ...options,
    attributes: [...fields, "domain_id"],
    rejectOnEmpty: true,
  });
  await community.update(adjusted(community, changes), { transaction });
  if (community.domain_id) {
    const domain = await models.Domain.findByPk(community.domain_id, {
      ...options,
      attributes: fields,
      rejectOnEmpty: true,
    });
    await domain.update(adjusted(domain, changes), { transaction });
  }
  return { community_id: community.id, domain_id: community.domain_id };
}
