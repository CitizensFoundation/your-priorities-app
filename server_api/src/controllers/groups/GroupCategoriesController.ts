import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import _ from "lodash";
import { type ApiHandler } from "../../httpTypes.js";
import { Op } from "sequelize";
import { sendGroupOrError } from "./responses.js";

export class GroupCategoriesController {
  static readonly list: ApiHandler = function (req, res) {
    models.Category.findAll({
      where: { group_id: req.params.id },
      limit: 20,
    })
      .then(function (categories) {
        if (categories) {
          log.info("Group Categories Viewed", {
            group: req.params.id,
            context: "view",
            user: toJson(req.user),
          });
          res.send(categories);
        } else {
          sendGroupOrError(
            res,
            req.params.id,
            "view",
            req.user,
            "Not found",
            404,
          );
        }
      })
      .catch(function (error) {
        sendGroupOrError(res, null, "view categories", req.user, error);
      });
  };

  static readonly postLocations: ApiHandler = function (req, res) {
    models.Post.findAll({
      where: {
        location: {
          [Op.ne]: null,
        },
        group_id: req.params.id,
      },
      attributes: models.Post.defaultAttributesPublic,
      order: [
        [{ model: models.Image, as: "PostHeaderImages" }, "updated_at", "asc"],
      ],
      include: [
        {
          model: models.Image,
          as: "PostHeaderImages",
          attributes: models.Image.defaultAttributesPublic,
          required: false,
        },
        {
          model: models.Group,
          attributes: ["id", "configuration"],
          required: true,
        },
      ],
    })
      .then(function (posts) {
        if (posts) {
          log.info("Group Post Locations Viewed", {
            communityId: req.params.id,
            userId: req.user ? req.user.id : -1,
          });

          var collectedIds = _.map(posts, function (post) {
            return post.id;
          });

          models.Post.getVideosForPosts(collectedIds, (error, videos) => {
            if (error) {
              sendGroupOrError(
                res,
                null,
                "view post locations",
                req.user,
                "Not found",
                404,
              );
            } else {
              if (videos?.length) {
                models.Post.addVideosToAllPosts(posts, videos);
              }
              res.send(posts);
            }
          });
        } else {
          sendGroupOrError(
            res,
            null,
            "view post locations",
            req.user,
            "Not found",
            404,
          );
        }
      })
      .catch(function (error) {
        sendGroupOrError(res, null, "view post locations", req.user, error);
      });
  };

  static readonly count: ApiHandler = async (req, res) => {
    const { tabName, id } = req.params;
    if (!["open", "failed", "successful", "in_progress"].includes(tabName))
      return sendGroupOrError(
        res,
        null,
        "categories_count",
        req.user,
        "Cant find status for posts",
      );
    const posts = models.Post.scope(tabName);
    const where = { group_id: id };
    try {
      const [categoriesCount, allPostCount] = await Promise.all([
        posts.count({
          attributes: ["category_id"],
          where,
          include: [{ model: models.Category }],
          group: ["category_id"],
        }),
        posts.count({ where }),
      ]);
      res.send({ categoriesCount, allPostCount });
    } catch (error) {
      sendGroupOrError(res, null, "categories_count", req.user, error);
    }
  };
}
