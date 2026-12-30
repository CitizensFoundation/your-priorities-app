import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import { type ApiHandler, userSummary } from "../../httpTypes.js";
import { Op, Sequelize } from "sequelize";

export class GroupContentController {
  static readonly publicAndPrivatePosts: ApiHandler = async (req, res) => {
    try {
      const posts = await models.Post.findAll({
        where: {
          group_id: req.params.groupId,
          [Op.and]: [
            Sequelize.literal(`"data"->'publicPrivateData' IS NOT NULL`),
          ],
        },
        order: [["created_at", "desc"]],
        attributes: [
          "id",
          [
            models.sequelize.literal("\"data\"->'publicPrivateData'"),
            "publicPrivateData",
          ],
        ],
      });
      res.send(posts);
    } catch (error) {
      log.error("Could not get get_posts_with_public_private", {
        err: error,
        context: "get_campaigns",
        user: toJson(userSummary(req.user)),
      });
      res.sendStatus(500);
    }
  };

  static readonly parentPoint: ApiHandler = async (req, res) => {
    try {
      const point = await models.Point.findOne({
        where: {
          group_id: req.params.groupId,
          id: req.params.pointId,
        },
        order: [
          [models.PointRevision, "created_at", "asc"],
          [
            models.User,
            { model: models.Image, as: "UserProfileImages" },
            "created_at",
            "asc",
          ],
        ],
        attributes: ["id", "content"],
        include: [
          {
            model: models.PointRevision,
            required: false,
          },
          {
            model: models.User,
            required: true,
            attributes: models.User.defaultAttributesWithSocialMediaPublic,
            include: [
              {
                model: models.Image,
                as: "UserProfileImages",
                attributes: ["id", "formats", "updated_at"],
                required: false,
              },
            ],
          },
        ],
      });
      res.send(point);
    } catch (error) {
      log.error("Could not get get_parent_point", {
        err: error,
        context: "get_campaigns",
        user: toJson(userSummary(req.user)),
      });
      res.sendStatus(500);
    }
  };
}
