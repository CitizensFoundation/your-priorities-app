import { Op } from "sequelize";
import _ from "lodash";
import models from "../../../models/index.cjs";
import type { AcActivity } from "../../../models/instances.js";
import { activitiesPage, enrichActivities, pageSize } from "./activities.js";
import { activitiesDefaultIncludes } from "./activityIncludes.js";
import {
  getCommonWhereOptions,
  scope,
  type FeedOptions,
} from "./news_feeds_utils.js";
import {
  getRecommendationFor,
  reportRecommendationError,
} from "../recommendations/client.js";

type ViewerOptions = FeedOptions & { user_id: number };
const threshold = 14;

async function filterRecommendations(
  rows: AcActivity[],
  options: ViewerOptions,
) {
  if (rows.length <= threshold) return rows;
  const all = new Set(
    rows.flatMap((row) =>
      row.post_id && row.user_id !== options.user_id ? [row.post_id] : [],
    ),
  );
  const { afterDate: after, beforeDate: before } = options;
  const ids = await getRecommendationFor(
    options.user_id,
    options,
    after || before ? { name: "date", after, before } : {},
  ).catch((error) => {
    reportRecommendationError(error);
    return [];
  });
  const selected = new Set(ids.filter((id) => all.has(id)));
  if (selected.size < threshold) {
    const rest = _.shuffle([...all].filter((id) => !selected.has(id)));
    for (const id of rest.slice(0, threshold - selected.size)) selected.add(id);
  }
  return rows.filter(
    (row) =>
      !row.post_id ||
      row.user_id === options.user_id ||
      selected.has(row.post_id),
  );
}

async function saveRange(
  options: ViewerOptions,
  rows: AcActivity[],
  latest_activity_at: Date,
  oldest_activity_at: Date,
) {
  await models.sequelize.transaction(async (transaction) => {
    const key = { user_id: options.user_id, ...scope(options) };
    await models.User.findByPk(key.user_id, {
      attributes: ["id"],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const saved = await models.AcNewsFeedItem.findAll({
      where: { ...key, ac_activity_id: { [Op.in]: rows.map((row) => row.id) } },
      attributes: ["ac_activity_id"],
      transaction,
    });
    const seen = new Set(saved.map((item) => item.ac_activity_id));
    const additions = rows
      .filter((row) => !seen.has(row.id))
      .map((row) => ({
        ...key,
        ac_activity_id: row.id,
        latest_activity_at: row.created_at,
        type: "newsFeed.dynamic.recommendation",
      }));
    if (additions.length)
      await models.AcNewsFeedItem.bulkCreate(additions, { transaction });
    const range = { ...key, latest_activity_at, oldest_activity_at };
    if (
      !(await models.AcNewsFeedProcessedRange.findOne({
        where: range,
        attributes: ["id"],
        transaction,
      }))
    )
      await models.AcNewsFeedProcessedRange.create(range, { transaction });
  });
}

async function savedActivities(
  options: ViewerOptions,
  start: Date,
  end: Date,
  type?: string,
) {
  const where = getCommonWhereOptions({
    ...options,
    dateColumn: "latest_activity_at",
    type,
    afterOrEqualFilter: start,
    beforeOrEqualFilter: end,
  });
  // Page feed IDs before loading many-to-many associations. Applying a limit
  // to a nested join can drop images and produce invalid PostgreSQL aliases.
  const items = await models.AcNewsFeedItem.findAll({
    where,
    attributes: ["ac_activity_id"],
    order: [["latest_activity_at", "desc"]],
    limit: pageSize,
  });
  const ids = items.flatMap((item) =>
    item.ac_activity_id ? [item.ac_activity_id] : [],
  );
  if (!ids.length) return [];
  return models.AcActivity.findAll({
    where: { id: { [Op.in]: ids } },
    order: [
      ["created_at", "desc"],
      [
        models.User,
        { model: models.Image, as: "UserProfileImages" },
        "created_at",
        "asc",
      ],
    ],
    include: activitiesDefaultIncludes(options),
  });
}

async function page(
  activities: AcActivity[],
  oldestProcessedActivityAt: Date | null,
) {
  const unique = [
    ...new Map(activities.map((item) => [item.id, item])).values(),
  ];
  unique.sort(
    (left, right) => right.created_at.getTime() - left.created_at.getTime(),
  );
  await enrichActivities(unique);
  return { activities: unique, oldestProcessedActivityAt };
}

export async function getCuratedNewsItems(options: ViewerOptions) {
  const where = getCommonWhereOptions({
    ...options,
    dateColumn: "latest_activity_at",
  });
  for (;;) {
    const range = await models.AcNewsFeedProcessedRange.findOne({
      where,
      order: [["latest_activity_at", "desc"]],
      attributes: ["id", "latest_activity_at", "oldest_activity_at", "deleted"],
    });
    const newer = await activitiesPage({
      ...options,
      afterFilter: range?.latest_activity_at,
    });
    if (newer.length) {
      const first = newer[0].created_at;
      const last = newer[newer.length - 1].created_at;
      const rows = await filterRecommendations(newer, options);
      await saveRange(options, rows, first, last);
      const other = await savedActivities(
        options,
        last,
        first,
        "newsFeed.from.notification.recommendation",
      );
      return page([...rows, ...other], last);
    }
    if (!range) return page([], null);
    const saved = await savedActivities(
      options,
      range.oldest_activity_at,
      range.latest_activity_at,
    );
    if (saved.length) return page(saved, range.oldest_activity_at);
    // All items in the processed interval have been removed. Retry the preceding interval.
    await range.update({ deleted: true });
  }
}
