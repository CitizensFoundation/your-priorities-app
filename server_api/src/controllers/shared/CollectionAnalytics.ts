import type { ApiHandler, YpRequest } from "../../httpTypes.js";
import log from "../../utils/loggerTs.js";
import { getFromAnalyticsApi } from "../../services/engine/analytics/client.js";
import {
  countModelRowsByTimePeriod,
  type Metric,
  type CollectionScope,
} from "../../services/engine/analytics/statsCalc.js";
import {
  getPlausibleStats,
  plausibleStatsProxy,
} from "../../services/engine/analytics/plausible/manager.js";

function analytics(read: (req: YpRequest) => Promise<unknown>): ApiHandler {
  return async (req, res) => {
    try {
      res.send(await read(req));
    } catch (error) {
      log.error("Analytics error", {
        id: req.params.id,
        userId: req.user?.id,
        error,
      });
      res.send({ nodata: true });
    }
  };
}

export function proxyStats(scope: CollectionScope | "post"): ApiHandler {
  return async (req, res) => {
    const key = scope + "Id";
    const id =
      scope === "community" &&
      typeof req.query.communityId === "string" &&
      req.query.communityId
        ? req.query.communityId
        : req.params[key];
    try {
      res.send(await plausibleStatsProxy(req.body.plausibleUrl, { [key]: id }));
    } catch (error) {
      log.error("Could not get Plausible statistics", { error });
      res.sendStatus(500);
    }
  };
}

export class CollectionAnalytics {
  readonly proxyStats: ApiHandler;
  constructor(private readonly scope: CollectionScope) {
    this.proxyStats = proxyStats(scope);
  }
  readonly wordCloud = analytics((req) =>
    getFromAnalyticsApi(req, "wordclouds", this.scope),
  );
  readonly similarityWeights = analytics(async (req) => {
    const content = await getFromAnalyticsApi(
      req,
      "similarities_weights",
      this.scope,
    );
    return JSON.parse(content.body);
  });

  private statistics(metric: Metric) {
    return analytics((req) =>
      countModelRowsByTimePeriod(req, this.scope, metric),
    );
  }
  readonly postStats = this.statistics("posts");
  readonly pointStats = this.statistics("points");
  readonly voteStats = this.statistics("votes");

  readonly series: ApiHandler = async (req, res) => {
    try {
      const type = req.params.type.replace(
        "realtime-visitors",
        "realtime/visitors",
      );
      const query = new URLSearchParams(req.url.split("?")[1]);
      query.set("site_id", process.env.PLAUSIBLE_SITE_NAME ?? "");
      res.send(await getPlausibleStats(type + "?" + query));
    } catch (error) {
      log.error("Could not get Plausible series", { error });
      res.sendStatus(500);
    }
  };
}
