import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import { type ApiHandler, userSummary } from "../../httpTypes.js";

export class DomainNewsController {
  static readonly removeActivity: ApiHandler = function (req, res) {
    models.AcActivity.findOne({
      where: {
        domain_id: req.params.domainId,
        id: req.params.activityId,
      },
    })
      .then(async function (activity) {
        if (!activity) return res.sendStatus(404);
        await activity.update({ deleted: true });
        res.send({ activityId: activity.id });
      })
      .catch(function (error) {
        log.error("Could not delete activity for domain", {
          err: error,
          context: "delete_activity",
          user: toJson(userSummary(req.user)),
        });
        res.sendStatus(500);
      });
  };

  static readonly create: ApiHandler = function (req, res) {
    models.Point.createNewsStory(req, req.body, function (error) {
      if (error) {
        log.error("Could not save news story point on domain", {
          err: error,
          context: "news_story",
          user: toJson(userSummary(req.user)),
        });
        res.sendStatus(500);
      } else {
        log.info("Point News Story Created", {
          context: "news_story",
          user: toJson(userSummary(req.user)),
        });
        res.sendStatus(200);
      }
    });
  };

  static readonly list: ApiHandler = async (req, res) => {
    try {
      const news = await models.AcActivity.findOne({
        where: { domain_id: req.params.id },
        order: [["created_at", "asc"]],
      });
      if (!news) return res.sendStatus(404);
      res.send(news);
    } catch (error) {
      log.error("Domain News Error", { error, domainId: req.params.id });
      res.sendStatus(500);
    }
  };
}
