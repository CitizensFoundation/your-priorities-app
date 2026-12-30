import type { Request } from "express";
import request from "../../../utils/requestCompat.js";
import type { Scope } from "../news_feeds/news_feeds_utils.js";
import airbrake from "../../utils/airbrake.js";
import log from "../../../utils/loggerTs.js";

export function reportRecommendationError(error: unknown) {
  const failure = error instanceof Error ? error : new Error(String(error));
  log.error("Recommendation service failed", { message: failure.message });
  void airbrake?.notify(failure).catch(() => {});
}

export interface DateRange {
  name?: string;
  after?: Date | string | null;
  before?: Date | string | null;
  limit?: number;
}

const headers = () => ({ "X-API-KEY": process.env.AC_ANALYTICS_KEY ?? "" });
export function eventsEnabled() {
  return (
    process.env.AC_ANALYTICS_POST_ACTIONS_ENABLED === "true" &&
    !!process.env.AC_ANALYTICS_BASE_URL
  );
}

export async function sendActions(
  endpoint: "addPostAction" | "addManyPostActions",
  body: object,
) {
  if (!eventsEnabled()) return;
  const url =
    process.env.AC_ANALYTICS_BASE_URL +
    endpoint +
    "/" +
    process.env.AC_ANALYTICS_CLUSTER_ID;
  await new Promise<void>((resolve, reject) =>
    request.post({ url, headers: headers(), json: body }, (error) =>
      error ? reject(error) : resolve(),
    ),
  );
}

export async function getRecommendationFor(
  userId: number,
  options: Scope,
  dateOptions: DateRange | null,
  req?: Request,
) {
  const base = process.env.AC_ANALYTICS_BASE_URL;
  const { domain_id, community_id, group_id } = options;
  const collection = domain_id
    ? "domain"
    : community_id
      ? "community"
      : group_id
        ? "group"
        : null;
  if (!base || !collection) return [];
  const id = domain_id || community_id || group_id;
  const url =
    base +
    "recommendations/" +
    collection +
    "/" +
    process.env.AC_ANALYTICS_CLUSTER_ID +
    "/" +
    id +
    "/" +
    userId;
  return new Promise<number[]>((resolve, reject) => {
    request.put<unknown>(
      {
        url,
        headers: headers(),
        json: {
          user_agent: req?.useragent?.source,
          ip_address: req?.clientIp,
          date_options: dateOptions,
        },
      },
      (error, response) => {
        if (error) return reject(error);
        if (
          !response ||
          response.statusCode !== 200 ||
          !Array.isArray(response.body)
        )
          return reject(
            new Error(
              "Invalid recommendation response: " + response?.statusCode,
            ),
          );
        resolve(
          response.body
            .map(Number)
            .filter((id) => Number.isSafeInteger(id) && id > 0),
        );
      },
    );
  });
}
