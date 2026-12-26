import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import { type ApiHandler, userSummary } from "../../httpTypes.js";
import { Op, literal } from "sequelize";
import { isValidDbId } from "../../utils/is_valid_db_id.js";
import { sendCommunityOrError } from "./responses.js";
import { getCommunityFolder } from "./folder.js";
import { getCommunity } from "./details.js";

export class CommunityDetailsController {
  static readonly folder: ApiHandler = async (req, res) => {
    try {
      const folder = await getCommunityFolder(req);
      if (!folder) return res.sendStatus(404);
      res.send(folder);
    } catch (error) {
      sendCommunityOrError(res, null, "getCommunityFolder", req.user, error);
    }
  };

  static readonly templates: ApiHandler = async (req, res) => {
    try {
      if (!req.user) return res.sendStatus(401);
      const userId = req.user.id;
      const domainId = req.params.domainId;

      const templateCommunities = await models.Community.findAll({
        where: {
          [Op.and]: [
            { domain_id: domainId },
            { "configuration.useAsTemplate": true },
            {
              [Op.or]: [
                // public templates
                { access: models.Community.ACCESS_PUBLIC },
                // templates where user is an admin
                literal(`"CommunityAdmins"."id" IS NOT NULL`),
              ],
            },
          ],
        },
        include: [
          {
            model: models.User,
            as: "CommunityAdmins",
            attributes: [],
            through: { attributes: [] },
            where: { id: userId },
            required: false,
          },
        ],
        attributes: ["id", "name"],
        order: [["name", "ASC"]],
      });

      res.send(templateCommunities || []);
    } catch (error) {
      log.error("Could not get template communities", {
        err: error,
        context: "getTemplates",
        user: toJson(userSummary(req.user)),
      });
      res.sendStatus(500);
    }
  };

  static readonly get: ApiHandler = async (req, res) => {
    if (!isValidDbId(req.params.id)) return res.sendStatus(404);
    try {
      const community = await getCommunity(req);
      if (!community) return res.sendStatus(404);
      res.send(community);
    } catch (error) {
      sendCommunityOrError(res, null, "view", req.user, error);
    }
  };

  static readonly basic: ApiHandler = function (req, res) {
    models.Community.findOne({
      where: {
        id: req.params.id,
      },
      order: [
        [
          { model: models.Image, as: "CommunityLogoImages" },
          "created_at",
          "asc",
        ],
        [
          { model: models.Image, as: "CommunityHeaderImages" },
          "created_at",
          "asc",
        ],
        [
          { model: models.Video, as: "CommunityLogoVideos" },
          "updated_at",
          "desc",
        ],
        [
          { model: models.Video, as: "CommunityLogoVideos" },
          { model: models.Image, as: "VideoImages" },
          "updated_at",
          "asc",
        ],
      ],
      attributes: models.Community.defaultAttributesPublic,
      include: [
        {
          model: models.Domain,
          attributes: models.Domain.defaultAttributesPublic,
        },
        {
          model: models.Image,
          as: "CommunityLogoImages",
          attributes: models.Image.defaultAttributesPublic,
          required: false,
        },
        {
          model: models.Image,
          as: "CommunityHeaderImages",
          attributes: models.Image.defaultAttributesPublic,
          required: false,
        },
        {
          model: models.Community,
          required: false,
          as: "CommunityFolder",
          attributes: ["id", "name", "description"],
        },
        {
          model: models.Video,
          as: "CommunityLogoVideos",
          attributes: ["id", "formats", "viewable", "public_meta"],
          required: false,
          include: [
            {
              model: models.Image,
              as: "VideoImages",
              attributes: ["formats", "updated_at"],
              required: false,
            },
          ],
        },
      ],
    })
      .then((community) => {
        if (community) {
          res.send(community);
        } else {
          sendCommunityOrError(
            res,
            req.params.id,
            "view",
            req.user,
            "Not found",
            404,
          );
        }
      })
      .catch((error) => {
        sendCommunityOrError(res, null, "view", req.user, error);
      });
  };

  static readonly groupFolders: ApiHandler = async (req, res) => {
    try {
      const groupFolders = await models.Group.findAll({
        where: {
          community_id: req.params.communityId,
          is_group_folder: true,
        },
        attributes: ["id", "name", "is_group_folder"],
      });
      res.send(groupFolders);
    } catch (error) {
      log.error("Could not get group_folders_simple", {
        err: error,
        context: "group_folders_simple",
        user: toJson(userSummary(req.user)),
      });
      res.sendStatus(500);
    }
  };
}
