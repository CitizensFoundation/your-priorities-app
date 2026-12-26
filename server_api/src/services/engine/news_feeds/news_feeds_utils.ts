import { Op, type WhereOptions } from "sequelize";
import type { Request } from "express";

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
  afterFilter?: Date;
  beforeFilter?: Date;
  afterOrEqualFilter?: Date;
  beforeOrEqualFilter?: Date;
  dateColumn?: "created_at" | "latest_activity_at" | "updated_at";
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

export function scope(options: Scope) {
  const { domain_id, community_id, group_id, post_id } = options;
  return {
    ...(domain_id && { domain_id }),
    ...(community_id && { community_id }),
    ...(group_id && { group_id }),
    ...(post_id && { post_id }),
  };
}

// An exclusive filter selects activity outside a processed interval. Inclusive
// bounds replay the saved interval. Pagination is applied on top of either.
function interval(options: FeedOptions) {
  const { beforeFilter, afterFilter, beforeOrEqualFilter, afterOrEqualFilter } =
    options;
  if (beforeFilter && afterFilter)
    return { [Op.or]: { [Op.lt]: beforeFilter, [Op.gt]: afterFilter } };
  if (beforeFilter) return { [Op.lt]: beforeFilter };
  if (afterFilter) return { [Op.gt]: afterFilter };
  if (beforeOrEqualFilter && afterOrEqualFilter)
    return {
      [Op.and]: { [Op.lte]: beforeOrEqualFilter, [Op.gte]: afterOrEqualFilter },
    };
  if (beforeOrEqualFilter) return { [Op.lte]: beforeOrEqualFilter };
  if (afterOrEqualFilter) return { [Op.gte]: afterOrEqualFilter };
  return undefined;
}

export function getCommonWhereDateOptions(options: FeedOptions): WhereOptions {
  const { dateColumn = "created_at", beforeDate, afterDate } = options;
  const filter = interval(options);
  const page = beforeDate
    ? { [Op.lt]: beforeDate }
    : afterDate
      ? { [Op.gt]: afterDate }
      : undefined;
  if (page && filter)
    return { [Op.and]: [{ [dateColumn]: page }, { [dateColumn]: filter }] };
  return page || filter ? { [dateColumn]: page ?? filter } : {};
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
