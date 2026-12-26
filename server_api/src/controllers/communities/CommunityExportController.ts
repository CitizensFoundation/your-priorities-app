import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import sanitizeFilename from "sanitize-filename";
import moment from "moment";
import { type ApiHandler, userSummary } from "../../httpTypes.js";
import export_utilsModule from "../../utils/export_utils.cjs";
const { getLoginsExportDataForCommunity, getUsersForCommunity } =
  export_utilsModule;

export class CommunityExportController {
  static readonly users: ApiHandler = function (req, res) {
    getUsersForCommunity(
      req.params.communityId,
      function (error: unknown, fileData: string | Buffer) {
        if (error) {
          log.error("Could not export users for community", {
            err: error,
            context: "export_users",
            user: toJson(userSummary(req.user)),
          });
          res.sendStatus(500);
        } else {
          models.Community.findOne({
            where: {
              id: req.params.communityId,
            },
            attributes: ["id", "name"],
          })
            .then(function (model) {
              if (model) {
                log.info("Got Users Exports", {
                  context: "export_users",
                  user: toJson(userSummary(req.user)),
                });
                var communityName = sanitizeFilename(model.name).replace(
                  / /g,
                  "",
                );
                var dateString = moment(new Date()).format("DD_MM_YY_HH_mm");
                var filename =
                  "users_export_for_community_id_" +
                  model.id +
                  "_" +
                  communityName +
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
                log.error("Cant find community", {
                  err: error,
                  context: "export_users",
                  user: toJson(userSummary(req.user)),
                });
                res.sendStatus(404);
              }
            })
            .catch(function (error) {
              log.error("Could not export for community", {
                err: error,
                context: "export_users",
                user: toJson(userSummary(req.user)),
              });
              res.sendStatus(500);
            });
        }
      },
    );
  };

  static readonly logins: ApiHandler = function (req, res) {
    getLoginsExportDataForCommunity(
      req.params.communityId,
      req.ypDomain.domain_name,
      function (error: unknown, fileData: string | Buffer) {
        if (error) {
          log.error("Could not export logins for commnity", {
            err: error,
            context: "export_group",
            user: toJson(userSummary(req.user)),
          });
          res.sendStatus(500);
        } else {
          models.Community.findOne({
            where: {
              id: req.params.communityId,
            },
            attributes: ["id", "name"],
          })
            .then(function (model) {
              if (model) {
                log.info("Got Login Exports", {
                  context: "export_logins",
                  user: toJson(userSummary(req.user)),
                });
                var communityName = sanitizeFilename(model.name).replace(
                  / /g,
                  "",
                );
                var dateString = moment(new Date()).format("DD_MM_YY_HH_mm");
                var filename =
                  "logins_export_for_community_id_" +
                  model.id +
                  "_" +
                  communityName +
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
                log.error("Cant find community", {
                  err: error,
                  context: "export_logins",
                  user: toJson(userSummary(req.user)),
                });
                res.sendStatus(404);
              }
            })
            .catch(function (error) {
              log.error("Could not export for community", {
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
