import { col, fn, Op, type Transaction } from "sequelize";
import _ from "lodash";
import models from "../../../models/index.cjs";
import {
  enrichActivities,
  feedCandidates,
  previewCandidates,
  pageSize,
  selectedActivities,
} from "./activities.js";
import { lockFeedRanges } from "./feedRanges.js";
import { activityVisibilityIncludes } from "./activityIncludes.js";
import {
  directNotification,
  dynamicRecommendation,
  feedInterval,
  getCommonWhereOptions,
  scope,
  type FeedOptions,
} from "./news_feeds_utils.js";
import {
  getRecommendationFor,
  reportRecommendationError,
} from "../recommendations/client.js";

type Candidates = Awaited<ReturnType<typeof feedCandidates>>;
type ViewerOptions = FeedOptions & { user_id: number };
const threshold = 14;
const maxRefreshAttempts = 3;

async function recommendations(options: ViewerOptions) {
  const { afterDate: after, beforeDate: before } = options;
  return getRecommendationFor(
    options.user_id,
    options,
    after || before ? { name: "date", after, before } : {},
  ).catch((error) => {
    reportRecommendationError(error);
    return [];
  });
}

function filterRecommendations(
  rows: Candidates,
  options: ViewerOptions,
  ids: number[],
) {
  if (rows.length <= threshold) return rows;
  const all = new Set(
    rows.flatMap((row) =>
      row.post_id && row.user_id !== options.user_id ? [row.post_id] : [],
    ),
  );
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

function applicableRange(options: ViewerOptions, transaction?: Transaction) {
  // An interval can contain more than one page of notification items.
  // Keep it eligible while there are items below the viewer's cursor.
  return models.AcNewsFeedProcessedRange.findOne({
    where: getCommonWhereOptions({
      ...options,
      dateColumn: options.beforeDate
        ? "oldest_activity_at"
        : "latest_activity_at",
    }),
    order: [
      ["latest_activity_at", "desc"],
      ["id", "desc"],
    ],
    attributes: ["id", "latest_activity_at", "oldest_activity_at", "deleted"],
    transaction,
  });
}

async function saveRange(
  options: ViewerOptions,
  previousId: number | undefined,
  ids: number[] | undefined,
) {
  return models.sequelize.transaction(async (transaction) => {
    const key = { user_id: options.user_id, ...scope(options) };
    await models.User.findByPk(key.user_id, {
      attributes: ["id"],
      transaction,
      lock: transaction.LOCK.NO_KEY_UPDATE,
    });
    await lockFeedRanges([options], "save", transaction);
    // Another request may have saved this page, or a move invalidated
    // our starting interval. Restart with that committed state before
    // shuffling or replacing any recommendations.
    const current = await applicableRange(options, transaction);
    if (current?.id !== previousId) return;
    const selection = { ...options, afterFilter: current?.latest_activity_at };
    const candidates = await feedCandidates(selection, transaction);
    // Retry outside the lock if an incoming batch crossed the threshold
    // and we now need to contact the recommendation service.
    if (!ids && candidates.length > threshold) return;
    const dates = await rangeDates(selection, candidates, transaction);
    if (!dates) return;
    const { latest_activity_at, oldest_activity_at } = dates;
    const rows = filterRecommendations(candidates, options, ids ?? []);
    const selected = rows.map((row) => row.id);
    const interval = {
      ...key,
      latest_activity_at: feedInterval(oldest_activity_at, latest_activity_at),
    };
    // Rebuilding a range replaces its previous selection. Keep explicit
    // notifications, other viewers and the rest of this timeline intact.
    await models.AcNewsFeedItem.update(
      { deleted: true },
      {
        where: {
          ...interval,
          ...dynamicRecommendation,
          ac_activity_id: { [Op.notIn]: selected },
        },
        transaction,
      },
    );
    const saved = await models.AcNewsFeedItem.findAll({
      where: { ...interval, ac_activity_id: { [Op.in]: selected } },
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
        ...dynamicRecommendation,
      }));
    if (additions.length)
      await models.AcNewsFeedItem.bulkCreate(additions, { transaction });
    const range = { ...key, latest_activity_at, oldest_activity_at };
    await models.AcNewsFeedProcessedRange.create(range, { transaction });
    return range;
  });
}

// Saved keys can predate a move. Check the current collection and the
// required visibility joins before either choosing dates or paging items.
function visibleItems(options: ViewerOptions) {
  return {
    where: getCommonWhereOptions({
      ...options,
      dateColumn: "latest_activity_at",
    }),
    include: [
      {
        model: models.AcActivity,
        attributes: [],
        required: true,
        where: scope(options),
        include: activityVisibilityIncludes(options),
      },
    ],
    raw: true as const,
  };
}

function directItems(
  options: ViewerOptions,
  limit: number,
  transaction?: Transaction,
) {
  return models.AcNewsFeedItem.findAll({
    ...visibleItems({ ...options, type: directNotification }),
    attributes: ["latest_activity_at"],
    order: [["latest_activity_at", "desc"]],
    limit,
    transaction,
  });
}

async function rangeDates(
  options: ViewerOptions,
  candidates: Candidates,
  transaction: Transaction,
) {
  // Endorsement and quality notifications need dates of their own, even
  // when this feed has no recommendation candidates. A full candidate
  // page cannot extend past its last timestamp without skipping candidates.
  const full = candidates.length >= pageSize;
  const direct = await directItems(options, full ? 1 : pageSize, transaction);
  let latest_activity_at = candidates[0]?.created_at;
  let oldest_activity_at = candidates.at(-1)?.created_at;
  for (const { latest_activity_at: at } of direct) {
    if (!latest_activity_at || at > latest_activity_at) latest_activity_at = at;
    if (!oldest_activity_at || (!full && at < oldest_activity_at))
      oldest_activity_at = at;
  }
  if (latest_activity_at && oldest_activity_at)
    return { latest_activity_at, oldest_activity_at };
}

async function savedActivities(options: ViewerOptions, start: Date, end: Date) {
  // Rank ties at exactly the precision carried by the next-page cursor.
  const latest = fn(
    "date_trunc",
    "milliseconds",
    fn("MAX", col("AcNewsFeedItem.latest_activity_at")),
  );
  const items = await models.AcNewsFeedItem.findAll({
    ...visibleItems({
      ...options,
      afterOrEqualFilter: start,
      beforeOrEqualFilter: end,
    }),
    attributes: ["ac_activity_id", [latest, "latest_activity_at"]],
    group: ["AcNewsFeedItem.ac_activity_id"],
    order: [
      [latest, "desc"],
      ["ac_activity_id", "desc"],
    ],
    limit: pageSize + 1,
  });
  // Fresh pages and replays both read the committed selection. Grouping
  // above deduplicates notifications for the same activity.
  const ranked: Array<[number, Date]> = [];
  for (const { ac_activity_id, latest_activity_at } of items) {
    if (!ac_activity_id) continue;
    // The raw MAX expression depends on the driver decoding a timestamp.
    if (
      !(latest_activity_at instanceof Date) ||
      !Number.isFinite(latest_activity_at.getTime())
    )
      throw new TypeError("Invalid saved activity timestamp");
    ranked.push([ac_activity_id, latest_activity_at]);
  }
  const more = ranked[pageSize];
  const last = ranked[pageSize - 1];
  const cursor = more ? last[1] : start;
  const beforeActivityId =
    more && more[1].getTime() === cursor.getTime() ? last[0] : undefined;
  const ids = ranked.slice(0, pageSize).map(([id]) => id);
  const activities = ids.length ? await selectedActivities(options, ids) : [];
  return { activities, cursor, beforeActivityId };
}

async function page(
  activities: Awaited<ReturnType<typeof selectedActivities>>,
  cursor: Date | null,
  beforeActivityId?: number,
) {
  await enrichActivities(activities);
  const oldestProcessedActivityAt =
    cursor && beforeActivityId
      ? `${cursor.toISOString()}~${beforeActivityId}`
      : cursor;
  return { activities, oldestProcessedActivityAt };
}

export async function getCuratedNewsItems(options: ViewerOptions) {
  let attempts = 0;
  for (;;) {
    const range = await applicableRange(options);
    const selection = { ...options, afterFilter: range?.latest_activity_at };
    // Repeatedly losing a selection between preview and save must not
    // spin forever. Fall back to the committed range for this cursor.
    const newer =
      attempts < maxRefreshAttempts
        ? await previewCandidates(selection, threshold + 1)
        : undefined;
    if (newer && (newer.length || (await directItems(selection, 1)).length)) {
      attempts++;
      // Never hold a transaction open across the recommendation service call.
      const ids =
        newer.length > threshold ? await recommendations(options) : undefined;
      const fresh = await saveRange(options, range?.id, ids);
      if (!fresh) continue;
      const saved = await savedActivities(
        options,
        fresh.oldest_activity_at,
        fresh.latest_activity_at,
      );
      if (saved.activities.length)
        return page(saved.activities, saved.cursor, saved.beforeActivityId);
      // The new range is now saved. Replay it if the selection disappeared.
      continue;
    }
    if (!range) return page([], null);
    const saved = await savedActivities(
      options,
      range.oldest_activity_at,
      range.latest_activity_at,
    );
    if (saved.activities.length)
      return page(saved.activities, saved.cursor, saved.beforeActivityId);
    // A partial read says nothing about the rest of the saved interval.
    if (
      saved.beforeActivityId ||
      saved.cursor > range.oldest_activity_at ||
      (options.beforeDate && options.beforeDate <= range.latest_activity_at)
    ) {
      // Paging to older items is progress. A repeated cursor is not.
      if (
        saved.cursor.getTime() === options.beforeDate?.getTime() &&
        saved.beforeActivityId === options.beforeActivityId
      )
        return page([], null);
      attempts = 0;
      options = {
        ...options,
        beforeDate: saved.cursor,
        beforeActivityId: saved.beforeActivityId,
      };
      continue;
    }
    if (options.afterDate && options.afterDate >= range.oldest_activity_at)
      return page([], null);
    // All items in the processed interval have been removed. Retry the preceding interval.
    await range.update({ deleted: true });
  }
}
