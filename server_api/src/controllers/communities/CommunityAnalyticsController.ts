import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import { type ApiHandler, userSummary } from "../../httpTypes.js";
import { Op } from "sequelize";
import community_mapping_toolsModule from "../../utils/community_mapping_tools.cjs";
const { getMapForCommunity } = community_mapping_toolsModule;
import plausiblemanagerModule from "../../services/engine/analytics/plausible/manager.cjs";
const { getPlausibleStats, plausibleStatsProxy } = plausiblemanagerModule;
import analyticsmanagerModule from "../../services/engine/analytics/manager.cjs";
const {
  getFromAnalyticsApi,
  sendBackAnalyticsResultsOrError,
  getParsedSimilaritiesContent,
} = analyticsmanagerModule;
import statsCalcModule from "../../services/engine/analytics/statsCalc.cjs";
const {
  countModelRowsByTimePeriod,
  getCommunityIncludes,
  getPointCommunityIncludes,
} = statsCalcModule;

export class CommunityAnalyticsController {
  static readonly wordCloud: ApiHandler = function (req, res) {
    getFromAnalyticsApi(
      req,
      "wordclouds",
      "community",
      req.params.id,
      function (error: unknown, content: { body?: string }) {
        sendBackAnalyticsResultsOrError(req, res, error, content);
      },
    );
  };

  static readonly similarityWeights: ApiHandler = function (req, res) {
    getFromAnalyticsApi(
      req,
      "similarities_weights",
      "community",
      req.params.id,
      function (error: unknown, content: { body?: string }) {
        sendBackAnalyticsResultsOrError(
          req,
          res,
          error ? error : content.body ? null : "noBody",
          getParsedSimilaritiesContent(content),
        );
      },
    );
  };

  static readonly postStats: ApiHandler = function (req, res) {
    countModelRowsByTimePeriod(
      req,
      "stats_posts_" + req.params.id + "_community",
      models.Post,
      {},
      getCommunityIncludes(req.params.id),
      (error: unknown, results: unknown) => {
        sendBackAnalyticsResultsOrError(req, res, error, results);
      },
    );
  };

  static readonly pointStats: ApiHandler = function (req, res) {
    countModelRowsByTimePeriod(
      req,
      "stats_points_" + req.params.id + "_community",
      models.Point,
      {},
      getPointCommunityIncludes(req.params.id),
      (error: unknown, results: unknown) => {
        sendBackAnalyticsResultsOrError(req, res, error, results);
      },
    );
  };

  static readonly voteStats: ApiHandler = function (req, res) {
    countModelRowsByTimePeriod(
      req,
      "stats_votes_" + req.params.id + "_community",
      models.AcActivity,
      {
        type: {
          [Op.in]: [
            "activity.post.opposition.new",
            "activity.post.endorsement.new",
            "activity.point.helpful.new",
            "activity.point.unhelpful.new",
          ],
        },
      },
      getCommunityIncludes(req.params.id),
      (error: unknown, results: unknown) => {
        sendBackAnalyticsResultsOrError(req, res, error, results);
      },
    );
  };

  static readonly recursiveMap: ApiHandler = async (req, res) => {
    try {
      let map = await getMapForCommunity(req.params.id, {
        targetLocale: req.query.useEnglish ? "en" : undefined,
      });
      if (map.children && map.children.length > 0) {
        map = map.children[0];
      }
      res.send(map);
    } catch (error) {
      log.error("Error in getting recursiveMap", { error });
      res.sendStatus(500);
    }
  };

  static readonly series: ApiHandler = async (req, res) => {
    // Example: "timeseries?site_id=your-priorities&period=7d";
    try {
      const questionMarkIndex = req.url.indexOf("?");
      const queryString = req.url.substr(questionMarkIndex + 1);
      const siteId = process.env.PLAUSIBLE_SITE_NAME;
      const type = req.params.type.replace(
        "realtime-visitors",
        "realtime/visitors",
      );
      const plausibleString = `${type}?${queryString}&site_id=${siteId}`;
      const plausibleData = await getPlausibleStats(plausibleString);
      log.info("GOT DATA");
      log.info(plausibleData);
      res.send(plausibleData);
    } catch (error) {
      log.error("Could not get getPlausibleSeries", {
        err: error,
        context: "getPlausibleSeries",
        user: toJson(userSummary(req.user)),
      });
      res.sendStatus(500);
    }
  };

  static readonly proxyStats: ApiHandler = async (req, res) => {
    const plausibleParams = {
      communityId:
        typeof req.query.communityId === "string" && req.query.communityId
          ? req.query.communityId
          : req.params.communityId,
    };

    try {
      const plausibleData = await plausibleStatsProxy(
        req.body.plausibleUrl,
        plausibleParams,
      );
      res.send(plausibleData);
    } catch (error) {
      log.error("Could not get plausibleStatsProxy", {
        err: error,
        context: "getPlausibleSeries",
        user: toJson(userSummary(req.user)),
      });
      res.sendStatus(500);
    }
  };
}
