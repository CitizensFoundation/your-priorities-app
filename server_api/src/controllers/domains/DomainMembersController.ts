import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import _ from "lodash";
import sanitizeFilename from "sanitize-filename";
import moment from "moment";
import { type ApiHandler, userSummary } from "../../httpTypes.js";
import export_utilsModule from "../../utils/export_utils.cjs";
const { getLoginsExportDataForDomain } = export_utilsModule;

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

  static readonly exportLogins: ApiHandler = function (req, res) {
    getLoginsExportDataForDomain(
      req.params.domainId,
      req.ypDomain.domain_name,
      function (error: unknown, fileData: string | Buffer) {
        if (error) {
          log.error("Could not export logins for domain", {
            err: error,
            context: "export_group",
            user: toJson(userSummary(req.user)),
          });
          res.sendStatus(500);
        } else {
          models.Domain.findOne({
            where: {
              id: req.params.domainId,
            },
            attributes: ["id", "name"],
          })
            .then(function (model) {
              if (model) {
                log.info("Got Login Exports", {
                  context: "export_logins",
                  user: toJson(userSummary(req.user)),
                });
                var domainName = sanitizeFilename(model.name).replace(/ /g, "");
                var dateString = moment(new Date()).format("DD_MM_YY_HH_mm");
                var filename =
                  "logins_export_for_domain_id_" +
                  model.id +
                  "_" +
                  domainName +
                  "_" +
                  dateString +
                  ".csv";
                res.set({
                  "content-type": "application/octet-stream; charset=utf-8",
                });
                res.charset = "utf-8";
                res.attachment(filename);
                res.send(fileData);
              } else {
                log.error("Cant find domain", {
                  err: error,
                  context: "export_logins",
                  user: toJson(userSummary(req.user)),
                });
                res.sendStatus(404);
              }
            })
            .catch(function (error) {
              log.error("Could not export for domain", {
                err: error,
                context: "export_logins",
                user: toJson(userSummary(req.user)),
              });
              res.sendStatus(500);
            });
        }
      },
    );
  };
}
