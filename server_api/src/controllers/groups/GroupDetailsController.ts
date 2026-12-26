import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { type ApiHandler } from "../../httpTypes.js";
import { isValidDbId } from "../../utils/is_valid_db_id.js";
import { sendGroupOrError } from "./responses.js";
import { getGroupFolder } from "./folder.js";
import { addVideosToGroup } from "./videos.js";

export class GroupDetailsController {
  static readonly hasNonOpenPosts: ApiHandler = (req, res) => {
    var PostsByNotOpen = models.Post.scope("not_open");
    PostsByNotOpen.count({ where: { group_id: req.params.id } })
      .then(function (count) {
        res.send({ hasNonOpenPosts: count != 0 });
      })
      .catch(function (error) {
        sendGroupOrError(res, null, "checkNonOpenPosts", req.user, error);
      });
  };

  static readonly configuration: ApiHandler = (req, res) => {
    models.Group.findOne({
      where: {
        id: req.params.id,
      },
      attributes: ["id", "configuration"],
    })
      .then((group) => {
        if (!group) return res.sendStatus(404);
        res.send(group.configuration);
      })
      .catch((error) => {
        sendGroupOrError(res, null, "configuration", req.user, error);
      });
  };

  static readonly folder: ApiHandler = async (req, res) => {
    if (!isValidDbId(req.params.groupFolderId)) return res.sendStatus(404);
    try {
      const group = await getGroupFolder(req);
      if (!group) return res.sendStatus(404);
      res.send({ group });
    } catch (error) {
      sendGroupOrError(res, null, "getGroupFolder", req.user, error);
    }
  };

  static readonly get: ApiHandler = function (req, res) {
    if (isValidDbId(req.params.id)) {
      models.Group.findOne({
        where: { id: req.params.id },
        attributes: models.Group.defaultAttributesPublic,
        order: [
          [{ model: models.Image, as: "GroupLogoImages" }, "created_at", "asc"],
          [
            { model: models.Image, as: "GroupHeaderImages" },
            "created_at",
            "asc",
          ],
          [
            models.Category,
            { model: models.Image, as: "CategoryIconImages" },
            "updated_at",
            "asc",
          ],
          [models.Category, "name", "asc"],
          [
            models.Community,
            { model: models.Image, as: "CommunityHeaderImages" },
            "created_at",
            "asc",
          ],
        ],
        include: [
          {
            model: models.Community,
            attributes: [
              "id",
              "theme_id",
              "name",
              "access",
              "google_analytics_code",
              "configuration",
              "language",
              "only_admins_can_create_groups",
            ],
            include: [
              {
                model: models.Domain,
                attributes: ["id", "theme_id", "name", "configuration"],
              },
              {
                model: models.Image,
                as: "CommunityHeaderImages",
                attributes: models.Image.defaultAttributesPublic,
                required: false,
              },
            ],
          },
          {
            model: models.Group,
            required: false,
            as: "GroupFolder",
            attributes: ["id", "name"],
          },
          {
            model: models.Category,
            required: false,
            include: [
              {
                model: models.Image,
                required: false,
                as: "CategoryIconImages",
                attributes: models.Image.defaultAttributesPublic,
                order: [
                  [
                    { model: models.Image, as: "CategoryIconImages" },
                    "updated_at",
                    "asc",
                  ],
                ],
              },
            ],
          },
          {
            model: models.Image,
            as: "GroupLogoImages",
            attributes: models.Image.defaultAttributesPublic,
            required: false,
          },
          {
            model: models.Image,
            as: "GroupHeaderImages",
            attributes: models.Image.defaultAttributesPublic,
            required: false,
          },
        ],
      })
        .then(function (group) {
          if (group) {
            addVideosToGroup(group, (error) => {
              if (error) {
                sendGroupOrError(res, null, "count_posts", req.user, error);
              } else {
                log.info("Group Viewed", {
                  id: group.id,
                  userId: req.user ? req.user.id : -1,
                });
                var PostsByNotOpen = models.Post.scope("not_open");
                PostsByNotOpen.count({ where: { group_id: req.params.id } })
                  .then(function (count) {
                    res.send({ group, hasNonOpenPosts: count != 0 });
                  })
                  .catch(function (error) {
                    sendGroupOrError(res, null, "count_posts", req.user, error);
                  });
              }
            });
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
          return null;
        })
        .catch(function (error) {
          sendGroupOrError(res, null, "view", req.user, error);
        });
    } else {
      res.sendStatus(404);
    }
  };
}
