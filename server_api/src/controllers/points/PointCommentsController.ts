import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import { type ApiHandler, userSummary } from "../../httpTypes.js";

export class PointCommentsController {
  static readonly list: ApiHandler = function (req, res) {
    models.Point.findAll({
      where: {
        parent_point_id: req.params.parentPointId,
      },
      order: [
        ["created_at", "asc"],
        [
          models.PointRevision,
          models.User,
          { model: models.Image, as: "UserProfileImages" },
          "created_at",
          "asc",
        ],
        [models.PointRevision, "created_at", "asc"],
      ],
      include: [
        {
          model: models.PointRevision,
          include: [
            {
              model: models.User,
              attributes: models.User.defaultAttributesWithSocialMediaPublic,
              include: [
                {
                  model: models.Image,
                  as: "UserProfileImages",
                  required: false,
                  through: { attributes: [] },
                },
              ],
            },
          ],
        },
      ],
    })
      .then(function (comments) {
        log.info("Point Comment for Parent Point", {
          context: "comment",
          user: req.user ? toJson(userSummary(req.user)) : null,
        });
        res.send(comments);
      })
      .catch(function (error) {
        log.error("Could not get comments for parent point", {
          err: error,
          context: "comment",
          user: req.user ? toJson(userSummary(req.user)) : null,
        });
        res.sendStatus(500);
      });
  };

  static readonly count: ApiHandler = function (req, res) {
    models.Point.count({
      where: {
        parent_point_id: req.params.parentPointId,
      },
      include: [
        {
          model: models.PointRevision,
          include: [
            {
              model: models.User,
              attributes: ["id", "name", "created_at"],
            },
          ],
        },
      ],
    })
      .then(function (commentsCount) {
        log.info("Point Comment Count for Parent Point", {
          context: "comment",
          user: req.user ? toJson(userSummary(req.user)) : null,
        });
        res.send({ count: commentsCount });
      })
      .catch(function (error) {
        log.error("Could not get comments count for parent point", {
          err: error,
          context: "comment",
          user: req.user ? toJson(userSummary(req.user)) : null,
        });
        res.sendStatus(500);
      });
  };

  static readonly add: ApiHandler = function (req, res) {
    models.Point.createComment(
      req,
      { parent_point_id: req.params.parentPointId, comment: req.body.comment },
      function (error) {
        if (error) {
          log.error("Could not save comment point on parent point", {
            err: error,
            context: "comment",
            user: toJson(userSummary(req.user)),
          });
          res.sendStatus(500);
        } else {
          log.info("Point Comment Created on Parent Point", {
            context: "news_story",
            user: toJson(userSummary(req.user)),
          });
          res.sendStatus(200);
        }
      },
    );
  };
}
