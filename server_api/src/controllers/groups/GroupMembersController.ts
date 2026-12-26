import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import _ from "lodash";
import { type ApiHandler, userSummary } from "../../httpTypes.js";

export class GroupMembersController {
  static readonly admins: ApiHandler = function (req, res) {
    models.Group.findOne({
      where: {
        id: req.params.groupId,
      },
      include: [
        {
          model: models.User,
          attributes: _.concat(
            models.User.defaultAttributesWithSocialMediaPublicAndEmail,
            ["created_at", "last_login_at"],
          ),
          as: "GroupAdmins",
          through: { attributes: [] },
          required: true,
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
      .then(function (group) {
        log.info("Got admin users", {
          context: "admin_users",
          user: toJson(userSummary(req.user)),
        });
        if (group) {
          res.send(group.GroupAdmins);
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
    models.Group.findOne({
      where: {
        id: req.params.groupId,
      },
      include: [
        {
          model: models.User,
          attributes: _.concat(
            models.User.defaultAttributesWithSocialMediaPublicAndEmail,
            ["created_at", "last_login_at"],
          ),
          as: "GroupPromoters",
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
      .then(function (group) {
        log.info("Got promotion users", {
          context: "promotion_users",
          user: toJson(userSummary(req.user)),
        });
        if (group) {
          res.send(group.GroupPromoters);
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
    models.Group.findOne({
      where: {
        id: req.params.groupId,
      },
      include: [
        {
          model: models.User,
          attributes: _.concat(
            models.User.defaultAttributesWithSocialMediaPublicAndEmail,
            ["created_at", "last_login_at"],
          ),
          as: "GroupUsers",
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
      .then(function (group) {
        log.info("Got users", {
          context: "users",
          user: toJson(userSummary(req.user)),
        });
        if (group) {
          res.send(group.GroupUsers);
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
