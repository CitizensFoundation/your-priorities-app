import { CollectionExports } from "../shared/CollectionExports.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import _ from "lodash";
import { type ApiHandler, userSummary } from "../../httpTypes.js";

export class DomainMembersController {
  static readonly users: ApiHandler = function (req, res) {
    models.Domain.findOne({
      where: {
        id: req.params.domainId,
      },
      include: [
        {
          model: models.User,
          attributes: _.concat(
            models.User.defaultAttributesWithSocialMediaPublicAndEmail,
            ["created_at", "last_login_at"],
          ),
          as: "DomainUsers",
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
      .then(function (domain) {
        log.info("Got users for domain", {
          context: "users",
          user: toJson(userSummary(req.user)),
        });
        if (domain) {
          res.send(domain.DomainUsers);
        } else {
          res.send([]);
        }
      })
      .catch(function (error) {
        log.error("Could not get users for domain", {
          err: error,
          context: "users",
          user: toJson(userSummary(req.user)),
        });
        res.sendStatus(500);
      });
  };

  static readonly admins: ApiHandler = function (req, res) {
    models.Domain.findOne({
      where: {
        id: req.params.domainId,
      },
      include: [
        {
          model: models.User,
          attributes: _.concat(
            models.User.defaultAttributesWithSocialMediaPublicAndEmail,
            ["created_at", "last_login_at"],
          ),
          as: "DomainAdmins",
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
      .then(function (domain) {
        log.info("Got admins for domain", {
          context: "users",
          user: toJson(userSummary(req.user)),
        });
        if (domain) {
          res.send(domain.DomainAdmins);
        } else {
          res.send([]);
        }
      })
      .catch(function (error) {
        log.error("Could not get admin users for domain", {
          err: error,
          context: "users",
          user: toJson(userSummary(req.user)),
        });
        res.sendStatus(500);
      });
  };

  static readonly exportLogins = CollectionExports.csv("domain", "logins");
}
