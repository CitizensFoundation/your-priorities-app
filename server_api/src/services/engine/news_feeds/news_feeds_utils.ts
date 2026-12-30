import { Op, type WhereOptions } from "sequelize";
import type { Request } from "express";

// Only these unlinked items are disposable when a selection changes.
export const dynamicRecommendation = {
  type: "newsFeed.dynamic.recommendation",
  ac_notification_id: null,
} as const;
export const directNotification = "newsFeed.from.notification.should";

export const defaultKeyActivities = [
  "activity.post.status.change",
  "activity.point.new",
  "activity.post.new",
  "activity.point.newsStory.new",
];

export type ScopeKey = "domain_id" | "community_id" | "group_id" | "post_id";
export type Scope = Partial<Record<ScopeKey, number | null>>;
export interface FeedOptions extends Scope {
  user_id?: number;
  type?: string;
  afterDate?: Date;
  beforeDate?: Date;
  beforeActivityId?: number;
  afterFilter?: Date;
  beforeFilter?: Date;
  afterOrEqualFilter?: Date;
  beforeOrEqualFilter?: Date;
  dateColumn?:
    "created_at" | "latest_activity_at" | "oldest_activity_at" | "updated_at";
}

export function dateOptions(query: Request["query"]) {
  return {
    ...(typeof query.afterDate === "string" && {
      afterDate: new Date(query.afterDate),
    }),
    ...(typeof query.beforeDate === "string" && {
      beforeDate: new Date(query.beforeDate),
    }),
  };
}

// The client passes oldestProcessedActivityAt back unchanged. Keep an
// ordinary ISO date unless a page ends in the middle of a timestamp.
export function feedDateOptions(query: Request["query"]) {
  const before = query.beforeDate;
  const cursor =
    typeof before === "string" && /^(.+Z)~([1-9]\d{0,9})$/.exec(before);
  if (!cursor) return dateOptions(query);
  return {
    ...dateOptions(query),
    beforeDate: new Date(cursor[1]),
    beforeActivityId: Number(cursor[2]),
  };
}

export function scope(options: Scope) {
  const { domain_id, community_id, group_id, post_id } = options;
  return {
    ...(domain_id && { domain_id }),
    ...(community_id && { community_id }),
    ...(group_id && { group_id }),
    ...(post_id && { post_id }),
  };
}

// Client cursors and persisted selections use JavaScript milliseconds.
// Keep comparisons on the indexed PostgreSQL column, including the entire
// last millisecond even when the source row has microsecond precision.
export function nextMillisecond(at: Date) {
  return new Date(at.getTime() + 1);
}

export function feedInterval(
  start: Date,
  end: Date,
): { [Op.gte]: Date; [Op.lt]: Date } {
  return { [Op.gte]: start, [Op.lt]: nextMillisecond(end) };
}

// An exclusive filter selects activity outside a processed interval. Inclusive
// bounds replay the saved interval. Pagination is applied on top of either.
function interval(options: FeedOptions) {
  const { beforeFilter, afterFilter, beforeOrEqualFilter, afterOrEqualFilter } =
    options;
  if (beforeFilter && afterFilter)
    return {
      [Op.or]: {
        [Op.lt]: beforeFilter,
        [Op.gte]: nextMillisecond(afterFilter),
      },
    };
  if (beforeFilter) return { [Op.lt]: beforeFilter };
  if (afterFilter) return { [Op.gte]: nextMillisecond(afterFilter) };
  if (beforeOrEqualFilter && afterOrEqualFilter)
    return feedInterval(afterOrEqualFilter, beforeOrEqualFilter);
  if (beforeOrEqualFilter)
    return { [Op.lt]: nextMillisecond(beforeOrEqualFilter) };
  if (afterOrEqualFilter) return { [Op.gte]: afterOrEqualFilter };
  return undefined;
}

export function getCommonWhereDateOptions(options: FeedOptions): WhereOptions {
  const {
    dateColumn = "created_at",
    beforeDate,
    beforeActivityId,
    afterDate,
  } = options;
  const filter = interval(options);
  let page: WhereOptions | undefined;
  if (beforeDate && beforeActivityId) {
    // The processed interval can itself start on the timestamp we are
    // continuing. Only individual activities have an ID tie-breaker.
    if (dateColumn === "oldest_activity_at") {
      page = { [dateColumn]: { [Op.lt]: nextMillisecond(beforeDate) } };
    } else {
      const id = dateColumn === "latest_activity_at" ? "ac_activity_id" : "id";
      page = {
        [Op.or]: [
          { [dateColumn]: { [Op.lt]: beforeDate } },
          {
            [dateColumn]: feedInterval(beforeDate, beforeDate),
            [id]: { [Op.lt]: beforeActivityId },
          },
        ],
      };
    }
  } else if (beforeDate) page = { [dateColumn]: { [Op.lt]: beforeDate } };
  else if (afterDate)
    page = {
      [dateColumn]:
        dateColumn === "updated_at"
          ? { [Op.gt]: afterDate }
          : { [Op.gte]: nextMillisecond(afterDate) },
    };
  if (!filter) return page ?? {};
  const bounds = { [dateColumn]: filter };
  return page ? { [Op.and]: [page, bounds] } : bounds;
}

export function getCommonWhereOptions(options: FeedOptions): WhereOptions {
  return {
    status: "active",
    deleted: false,
    ...(options.user_id && { user_id: options.user_id }),
    ...(options.type && { type: options.type }),
    ...scope(options),
    ...getCommonWhereDateOptions(options),
  };
}
