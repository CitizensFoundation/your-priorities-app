import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import { type ApiHandler, userSummary } from "../../httpTypes.js";

export class GroupNewsController {
  static readonly removeActivity: ApiHandler = function (req, res) {
    models.AcActivity.findOne({
      where: {
        group_id: req.params.groupId,
        id: req.params.activityId,
      },
    })
      .then(function (activity) {
        if (!activity) {
          res.sendStatus(404);
          return;
        }
        activity.deleted = true;
        return activity.save().then(function () {
          res.send({ activityId: activity.id });
        });
      })
      .catch(function (error) {
        log.error("Could not delete activity for group", {
          err: error,
          context: "delete_activity",
          user: toJson(userSummary(req.user)),
        });
        res.sendStatus(500);
      });
  };

  static readonly postStory: ApiHandler = function (req, res) {
    models.Point.createNewsStory(req, req.body, function (error) {
      if (error) {
        log.error("Could not save news story point on post", {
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

  static readonly createStory: ApiHandler = function (req, res) {
    models.Point.createNewsStory(req, req.body, function (error, point) {
      if (error) {
        log.error("Could not save news story point on group", {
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
        res.send({
          point_id: point ? point.id : null,
        });
      }
    });
  };
}
