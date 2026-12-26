import type { Post } from "../models/instances.js";
import { Op, type Transaction } from "sequelize";
import models from "../models/index.cjs";
import type { DbId } from "../models/methods.js";

export async function refreshRating(
  post: Post,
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
    where: { post_id, value: 1 },
    transaction,
  });
  const counter_endorsements_down = await models.Endorsement.count({
    where: { post_id, value: -1 },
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
    where: { point_id, value: 1 },
    transaction,
  });
  const counter_quality_down = await models.PointQuality.count({
    where: { point_id, value: -1 },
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
  const common = { attributes: ["user_id"], transaction, raw: true };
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

export async function refreshGroup(group_id: DbId, transaction?: Transaction) {
  const group = await models.Group.findByPk(group_id, {
    attributes: ["id"],
    transaction,
  });
  if (!group) throw new Error("Group not found");
  const postCount = await models.Post.count({
    where: { group_id },
    transaction,
  });
  const pointCount = await models.Point.count({
    where: { group_id },
    transaction,
  });
  const allUsers = await contributors(group_id, transaction);
  const userCount = allUsers.length;
  await group.update(
    {
      counter_posts: postCount,
      counter_points: pointCount,
      counter_users: Math.max(userCount, 1),
    },
    { transaction },
  );
  return { postCount, pointCount, userCount, allUsers };
}

export async function refreshCommunity(
  communityId: DbId,
  transaction?: Transaction,
) {
  const community = await models.Community.findByPk(communityId, {
    attributes: ["id"],
    transaction,
  });
  if (!community) return;
  const groups = await models.Group.findAll({
    where: { community_id: communityId, is_group_folder: false },
    attributes: ["id"],
    order: [["id", "asc"]],
    transaction,
  });
  const users = new Set<number>();
  let counter_posts = 0,
    counter_points = 0;
  for (const group of groups) {
    const counts = await refreshGroup(group.id, transaction);
    counter_posts += counts.postCount;
    counter_points += counts.pointCount;
    for (const id of counts.allUsers) users.add(id);
  }
  await community.update(
    { counter_points, counter_posts, counter_users: Math.max(users.size, 1) },
    { transaction },
  );
}
