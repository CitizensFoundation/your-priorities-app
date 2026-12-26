import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import _ from "lodash";
import { type ApiHandler } from "../../httpTypes.js";
import { Op } from "sequelize";
import { sendCommunityOrError } from "./responses.js";

export class CommunityPostsController {
  static readonly list: ApiHandler = function (req, res) {
    const where = { status: "published", deleted: false };

    let postOrder = "(counter_endorsements_up-counter_endorsements_down) DESC";

    if (req.query.sortBy == "newest") {
      postOrder = "created_at DESC";
    } else if (req.query.sortBy == "most_debated") {
      postOrder = "counter_points DESC";
    } else if (req.query.sortBy == "random") {
      postOrder = "created_at DESC";
    }

    const limit = req.query.limit ? Math.max(Number(req.query.limit), 25) : 7;

    models.Post.findAll({
      where,
      attributes: [
        "id",
        "name",
        "description",
        "status",
        "official_status",
        "counter_endorsements_up",
        "cover_media_type",
        "counter_endorsements_down",
        "counter_points",
        "counter_flags",
        "data",
        "location",
        "created_at",
      ],
      order: [
        models.sequelize.literal(postOrder),
        [{ model: models.Image, as: "PostHeaderImages" }, "updated_at", "asc"],
        [
          models.Group,
          { model: models.Image, as: "GroupLogoImages" },
          "updated_at",
          "asc",
        ],
      ],
      include: [
        {
          model: models.Group,
          required: true,
          where: {
            access: {
              [Op.in]: [
                models.Group.ACCESS_OPEN_TO_COMMUNITY,
                models.Group.ACCESS_PUBLIC,
              ],
            },
          },
          attributes: ["id", "configuration"],
          include: [
            {
              model: models.Image,
              as: "GroupLogoImages",
              attributes: models.Image.defaultAttributesPublic,
              required: false,
            },
            {
              model: models.Community,
              required: true,
              where: {
                id: req.params.communityId,
              },
              attributes: ["id", "configuration"],
            },
          ],
        },
        {
          model: models.Image,
          attributes: models.Image.defaultAttributesPublic,
          as: "PostHeaderImages",
          required: false,
        },
      ],
    })
      .then(function (posts) {
        log.info("Got posts", { context: "posts" });
        if (posts) {
          res.send(_.dropRight(posts, limit));
        } else {
          res.send([]);
        }
      })
      .catch(function (error) {
        log.error("Could not get posts", { err: error, context: "posts" });
        res.sendStatus(500);
      });
  };

  static readonly locations: ApiHandler = function (req, res) {
    models.Post.findAll({
      where: {
        location: {
          [Op.ne]: null,
        },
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
          attributes: models.Group.defaultAttributesPublic,
          where: {
            access: {
              [Op.in]: [
                models.Group.ACCESS_OPEN_TO_COMMUNITY,
                models.Group.ACCESS_PUBLIC,
              ],
            },
          },
          required: true,
          include: [
            {
              model: models.Community,
              attributes: models.Community.defaultAttributesPublic,
              where: { id: req.params.id },
              required: true,
            },
          ],
        },
      ],
    })
      .then(function (posts) {
        if (posts) {
          log.info("Community Post Locations Viewed", {
            communityId: req.params.id,
            context: "view",
            user: toJson(req.user),
          });

          const collectedIds = posts.map((post) => post.id);

          models.Post.getVideosForPosts(collectedIds, (error, videos) => {
            if (error) {
              sendCommunityOrError(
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
          sendCommunityOrError(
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
        sendCommunityOrError(res, null, "view post locations", req.user, error);
      });
  };
}
