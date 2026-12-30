import type { Editable } from "../../../models/queries.js";
import type { Transaction } from "sequelize";
import models from "../../../models/index.cjs";
import type { Group } from "../../../models/instances.js";
import {
  groupContentCounts,
  refreshRecursiveCommunity,
} from "../../../utils/contentCounters.js";
import { ordinaryGroup } from "../../../utils/contentSelection.js";
import {
  lockFolders,
  parentFolders,
  refreshLockedFolder,
} from "../../../utils/groupFolderCounters.js";

type Totals = { counter_posts: number | null; counter_points: number | null };

function sum(rows: Totals[]) {
  let counter_posts = 0,
    counter_points = 0;
  for (const row of rows) {
    counter_posts += row.counter_posts ?? 0;
    counter_points += row.counter_points ?? 0;
  }
  return { counter_posts, counter_points };
}

async function countOrdinaryGroup(
  group: Editable<Group, "id" | "configuration" | "countGroupUsers">,
  transaction: Transaction,
  includeUsers: boolean,
) {
  const counts = await groupContentCounts(group, transaction);
  const members = includeUsers
    ? { counter_users: await group.countGroupUsers({ transaction }) }
    : {};
  await group.update({ ...counts, ...members }, { transaction });
}

// Moderation needs to verify the locked owners before making its changes,
// then recount the same groups and paths after the changes.
export async function lockGroupCounters(
  ids: number[],
  transaction: Transaction,
) {
  // All recounts lock ordinary groups first, then folders from the leaves
  // up, then communities and domains. Break ties within a level by ID.
  const groups = await models.Group.findAll({
    where: { id: ids, ...ordinaryGroup },
    attributes: ["id", "community_id", "in_group_folder_id", "configuration"],
    order: [["id", "asc"]],
    lock: transaction.LOCK.NO_KEY_UPDATE,
    transaction,
  });
  const selectedFolders = await models.Group.findAll({
    where: { id: ids, is_group_folder: true },
    attributes: ["id", "community_id"],
    transaction,
  });
  const folders = await lockFolders(
    [...parentFolders(groups), ...selectedFolders],
    transaction,
  );
  const requested = new Set(ids);
  const selected: Pick<Group, "id" | "community_id">[] = [
    ...groups,
    ...folders.filter((folder) => requested.has(folder.id)),
  ];
  async function refresh(includeUsers: boolean) {
    for (const group of groups)
      await countOrdinaryGroup(group, transaction, includeUsers);
    for (const folder of folders)
      await refreshLockedFolder(folder, transaction, includeUsers);
    return new Set<number>(
      selected.flatMap(({ community_id }) =>
        community_id ? [community_id] : [],
      ),
    );
  }
  async function refreshContent() {
    await countParents(await refresh(false), new Set(), transaction, false);
  }
  return { selected, refresh, refreshContent };
}

export async function countGroups(
  ids: number[],
  transaction: Transaction,
  includeUsers = true,
) {
  if (!ids.length) return new Set<number>();
  const counters = await lockGroupCounters(ids, transaction);
  return counters.refresh(includeUsers);
}

export async function countGroup(
  id: number,
  transaction: Transaction,
  includeUsers = true,
) {
  const [communityId] = await countGroups([id], transaction, includeUsers);
  return communityId;
}

export async function countCommunity(
  id: number,
  transaction: Transaction,
  includeUsers = true,
) {
  const community = await models.Community.findByPk(id, {
    attributes: ["id", "domain_id", "configuration"],
    lock: transaction.LOCK.NO_KEY_UPDATE,
    transaction,
  });
  if (!community) return;
  if (community.configuration?.recalculateCountersRecursively) {
    await refreshRecursiveCommunity(community, transaction, includeUsers);
    return community.domain_id;
  }
  const rows = await models.Group.findAll({
    where: { community_id: id, ...ordinaryGroup },
    attributes: ["counter_posts", "counter_points"],
    transaction,
  });
  const members = includeUsers
    ? { counter_users: await community.countCommunityUsers({ transaction }) }
    : {};
  await community.update({ ...sum(rows), ...members }, { transaction });
  return community.domain_id;
}

export async function countDomain(
  id: number,
  transaction: Transaction,
  includeUsers = true,
) {
  const domain = await models.Domain.findByPk(id, {
    attributes: ["id"],
    lock: transaction.LOCK.NO_KEY_UPDATE,
    transaction,
  });
  if (!domain) return;
  const rows = await models.Community.findAll({
    where: { domain_id: id },
    attributes: ["counter_posts", "counter_points"],
    transaction,
  });
  const members = includeUsers
    ? { counter_users: await domain.countDomainUsers({ transaction }) }
    : {};
  await domain.update({ ...sum(rows), ...members }, { transaction });
}

/** Read fresh children after each recount so parents never sum stale model instances. */
export async function recountMemberships(
  groups: number[],
  communities: number[],
  domains: number[],
  transaction: Transaction,
) {
  const parents = await countGroups(groups, transaction);
  for (const id of communities) parents.add(id);
  await countParents(parents, new Set(domains), transaction, true);
}

/** A move can repair conflicting reply keys even between sibling groups.
 * Recount content through the domain without changing membership totals. */
export async function recountMovedGroups(
  groups: number[],
  transaction: Transaction,
) {
  const counters = await lockGroupCounters(groups, transaction);
  await counters.refreshContent();
}

async function countParents(
  parents: Set<number>,
  roots: Set<number>,
  transaction: Transaction,
  includeUsers: boolean,
) {
  for (const id of [...parents].sort((a, b) => a - b)) {
    const root = await countCommunity(id, transaction, includeUsers);
    if (root) roots.add(root);
  }
  for (const id of [...roots].sort((a, b) => a - b))
    await countDomain(id, transaction, includeUsers);
}
