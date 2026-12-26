import type { Transaction } from "sequelize";
import models from "../../../models/index.cjs";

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

export async function countGroup(
  id: number,
  transaction: Transaction,
  includeUsers = true,
) {
  const group = await models.Group.findByPk(id, {
    attributes: ["id", "community_id"],
    transaction,
  });
  if (!group) return;
  const counter_posts = await models.Post.count({
    where: { group_id: id },
    transaction,
  });
  const counter_points = await models.Point.count({
    include: [
      {
        model: models.Post,
        where: { group_id: id },
        required: true,
        attributes: [],
      },
    ],
    transaction,
  });
  const members = includeUsers
    ? { counter_users: await group.countGroupUsers({ transaction }) }
    : {};
  await group.update(
    { counter_posts, counter_points, ...members },
    { transaction },
  );
  return group.community_id;
}

export async function countCommunity(
  id: number,
  transaction: Transaction,
  includeUsers = true,
) {
  const community = await models.Community.findByPk(id, {
    attributes: ["id", "domain_id"],
    transaction,
  });
  if (!community) return;
  const rows = await models.Group.findAll({
    where: { community_id: id, is_group_folder: false },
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
  const parents = new Set(communities);
  const roots = new Set(domains);
  for (const id of new Set(groups)) {
    const parent = await countGroup(id, transaction);
    if (parent) parents.add(parent);
  }
  for (const id of parents) {
    const root = await countCommunity(id, transaction);
    if (root) roots.add(root);
  }
  for (const id of roots) await countDomain(id, transaction);
}
