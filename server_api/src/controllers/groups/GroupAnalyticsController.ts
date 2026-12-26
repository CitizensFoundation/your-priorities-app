import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import { type ApiHandler, userSummary } from "../../httpTypes.js";
import { Op } from "sequelize";
import plausible from "../../services/engine/analytics/plausible/manager.cjs";
const { getPlausibleStats, plausibleStatsProxy } = plausible;
import managerModule from "../../services/engine/analytics/manager.cjs";
const {
  getFromAnalyticsApi,
  sendBackAnalyticsResultsOrError,
  getParsedSimilaritiesContent,
} = managerModule;
import statsCalcModule from "../../services/engine/analytics/statsCalc.cjs";
const { countModelRowsByTimePeriod, getGroupIncludes, getPointGroupIncludes } =
  statsCalcModule;

export class GroupAnalyticsController {
  static readonly wordCloud: ApiHandler = function (req, res) {
    getFromAnalyticsApi(
      req,
      "wordclouds",
      "group",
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
      "group",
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
      "stats_posts_" + req.params.id + "_group",
      models.Post,
      {},
      getGroupIncludes(req.params.id),
      (error: unknown, results: unknown) => {
        sendBackAnalyticsResultsOrError(req, res, error, results);
      },
    );
  };

  static readonly pointStats: ApiHandler = function (req, res) {
    countModelRowsByTimePeriod(
      req,
      "stats_points_" + req.params.id + "_group",
      models.Point,
      {},
      getPointGroupIncludes(req.params.id),
      (error: unknown, results: unknown) => {
        sendBackAnalyticsResultsOrError(req, res, error, results);
      },
    );
  };

  static readonly voteStats: ApiHandler = function (req, res) {
    countModelRowsByTimePeriod(
      req,
      "stats_votes_" + req.params.id + "_group",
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
      getGroupIncludes(req.params.id),
      (error: unknown, results: unknown) => {
        sendBackAnalyticsResultsOrError(req, res, error, results);
      },
    );
  };

  static readonly proxyStats: ApiHandler = async (req, res) => {
    try {
      const plausibleData = await plausibleStatsProxy(req.body.plausibleUrl, {
        groupId: req.params.groupId,
      });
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
}
