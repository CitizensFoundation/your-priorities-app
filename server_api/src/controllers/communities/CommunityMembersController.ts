import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import _ from "lodash";
import { type ApiHandler, userSummary } from "../../httpTypes.js";

export class CommunityMembersController {
  static readonly admins: ApiHandler = function (req, res) {
    models.Community.findOne({
      where: {
        id: req.params.communityId,
      },
      include: [
        {
          model: models.User,
          attributes: _.concat(
            models.User.defaultAttributesWithSocialMediaPublicAndEmail,
            ["created_at", "last_login_at"],
          ),
          as: "CommunityAdmins",
          required: true,
          through: { attributes: [] },
          include: [
            {
              model: models.Organization,
              attributes: ["id", "name"],
              as: "OrganizationUsers",
              required: false,
            },
          ],
        },
      ],
    })
      .then(function (community) {
        log.info("Got admin users", {
          context: "admin_users",
          user: toJson(userSummary(req.user)),
        });
        if (community) {
          res.send(community.CommunityAdmins);
        } else {
          res.send([]);
        }
      })
      .catch(function (error) {
        log.error("Could not get admin users", {
          err: error,
          context: "admin_users",
          user: toJson(userSummary(req.user)),
        });
        res.sendStatus(500);
      });
  };

  static readonly promoters: ApiHandler = function (req, res) {
    models.Community.findOne({
      where: {
        id: req.params.communityId,
      },
      include: [
        {
          model: models.User,
          attributes: _.concat(
            models.User.defaultAttributesWithSocialMediaPublicAndEmail,
            ["created_at", "last_login_at"],
          ),
          as: "CommunityPromoters",
          required: true,
          through: { attributes: [] },
          include: [
            {
              model: models.Organization,
              attributes: ["id", "name"],
              as: "OrganizationUsers",
              required: false,
            },
          ],
        },
      ],
    })
      .then(function (community) {
        log.info("Got promotion users", {
          context: "promotion_users",
          user: toJson(userSummary(req.user)),
        });
        if (community) {
          res.send(community.CommunityPromoters);
        } else {
          res.send([]);
        }
      })
      .catch(function (error) {
        log.error("Could not get promotion users", {
          err: error,
          context: "promotion_users",
          user: toJson(userSummary(req.user)),
        });
        res.sendStatus(500);
      });
  };

  static readonly users: ApiHandler = function (req, res) {
    models.Community.findOne({
      where: {
        id: req.params.communityId,
      },
      include: [
        {
          model: models.User,
          attributes: _.concat(
            models.User.defaultAttributesWithSocialMediaPublicAndEmail,
            ["created_at", "last_login_at"],
          ),
          as: "CommunityUsers",
          required: true,
          through: { attributes: [] },
          include: [
            {
              model: models.Organization,
              attributes: ["id", "name"],
              as: "OrganizationUsers",
              required: false,
            },
          ],
        },
      ],
    })
      .then(function (community) {
        log.info("Got users", {
          context: "users",
          user: toJson(userSummary(req.user)),
        });
        if (community) {
          res.send(community.CommunityUsers);
        } else {
          res.send([]);
        }
      })
      .catch(function (error) {
        log.error("Could not get admin users", {
          err: error,
          context: "users",
          user: toJson(userSummary(req.user)),
        });
        res.sendStatus(500);
      });
  };
}
