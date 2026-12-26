import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import { type ApiHandler, userSummary } from "../../httpTypes.js";
import { Op } from "sequelize";
import plausiblemanagerModule from "../../services/engine/analytics/plausible/manager.cjs";
const { plausibleStatsProxy } = plausiblemanagerModule;
import analyticsmanagerModule from "../../services/engine/analytics/manager.cjs";
const {
  getFromAnalyticsApi,
  sendBackAnalyticsResultsOrError,
  getParsedSimilaritiesContent,
} = analyticsmanagerModule;
import statsCalcModule from "../../services/engine/analytics/statsCalc.cjs";
const {
  countModelRowsByTimePeriod,
  getDomainIncludes,
  getPointDomainIncludes,
} = statsCalcModule;

export class DomainAnalyticsController {
  static readonly wordCloud: ApiHandler = function (req, res) {
    getFromAnalyticsApi(
      req,
      "wordclouds",
      "domain",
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
      "domain",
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
      "stats_posts" + req.params.id + "_domain",
      models.Post,
      {},
      getDomainIncludes(req.params.id),
      (error: unknown, results: unknown) => {
        sendBackAnalyticsResultsOrError(req, res, error, results);
      },
    );
  };

  static readonly pointStats: ApiHandler = function (req, res) {
    countModelRowsByTimePeriod(
      req,
      "stats_points" + req.params.id + "_domain",
      models.Point,
      {},
      getPointDomainIncludes(req.params.id),
      (error: unknown, results: unknown) => {
        sendBackAnalyticsResultsOrError(req, res, error, results);
      },
    );
  };

  static readonly voteStats: ApiHandler = function (req, res) {
    countModelRowsByTimePeriod(
      req,
      "stats_votes_" + req.params.id + "_domain",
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
      getDomainIncludes(req.params.id),
      (error: unknown, results: unknown) => {
        sendBackAnalyticsResultsOrError(req, res, error, results);
      },
    );
  };

  static readonly proxyStats: ApiHandler = async (req, res) => {
    try {
      const plausibleData = await plausibleStatsProxy(req.body.plausibleUrl, {
        domainId: req.params.domainId,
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
}
