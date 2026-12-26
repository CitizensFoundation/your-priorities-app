import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import _ from "lodash";
import moment from "moment";
import sanitizeFilename from "sanitize-filename";
import queue from "../../services/workers/queue.cjs";
import { type ApiHandler, userSummary } from "../../httpTypes.js";
import export_utilsModule from "../../utils/export_utils.cjs";
const { getExportFileDataForGroup } = export_utilsModule;
import docx_utilsModule from "../../utils/docx_utils.cjs";
const { exportGroupToDocx } = docx_utilsModule;

export class GroupReportsController {
  static readonly start: ApiHandler = function (req, res) {
    if (!req.user) return res.sendStatus(401);
    const userId = req.user.id;
    const reportType =
      req.params.type === "docx"
        ? "start-docx-report-generation"
        : req.params.type === "xls"
          ? "start-xls-report-generation"
          : undefined;
    if (!reportType) return res.sendStatus(400);
    models.AcBackgroundJob.createJob({}, {}, (error, jobId) => {
      if (error || jobId === undefined) {
        log.error("Could not create backgroundJob", {
          err: error,
          context: "start_report_creation",
          user: toJson(userSummary(req.user)),
        });
        res.sendStatus(500);
      } else {
        queue.add(
          "process-reports",
          {
            type: reportType,
            userId,
            exportType: req.params.type,
            translateLanguage:
              typeof req.query.translateLanguage === "string"
                ? req.query.translateLanguage
                : undefined,
            jobId,
            groupId: req.params.groupId,
          },
          "critical",
        );

        res.send({ jobId });
      }
    });
  };

  static readonly progress: ApiHandler = function (req, res) {
    models.AcBackgroundJob.findOne({
      where: {
        id: req.params.jobId,
      },
      attributes: ["id", "progress", "error", "data"],
    })
      .then((job) => {
        res.send(job);
      })
      .catch((error) => {
        log.error("Could not get backgroundJob", {
          err: error,
          context: "start_report_creation",
          user: toJson(userSummary(req.user)),
        });
        res.sendStatus(500);
      });
  };

  private static exportFile(format: "csv" | "docx"): ApiHandler {
    return async (req, res) => {
      try {
        const group = await models.Group.findByPk(req.params.groupId, {
          attributes: ["id", "name", "community_id", "configuration"],
        });
        if (!group) return res.sendStatus(404);
        const host = req.ypDomain.domain_name;
        const data = await new Promise<Buffer | string>((resolve, reject) => {
          const done = (error: unknown, fileData?: Buffer | string) =>
            error || fileData == null
              ? reject(error ?? new Error("Export is empty"))
              : resolve(fileData);
          if (format === "csv") getExportFileDataForGroup(group, host, done);
          else
            exportGroupToDocx(
              group,
              host,
              typeof req.query.translateLanguage === "string"
                ? req.query.translateLanguage
                : undefined,
              done,
            );
        });
        const name = sanitizeFilename(group.name).replace(/ /g, "");
        const filename =
          [
            "ideas_and_points_group_export",
            group.community_id,
            req.params.groupId,
            name,
            moment().format("DD_MM_YY_HH_mm"),
          ].join("_") +
          "." +
          format;
        res.attachment(filename);
        res.send(data);
      } catch (error) {
        log.error("Could not export group", { error, format });
        res.sendStatus(500);
      }
    };
  }
  static readonly exportData = GroupReportsController.exportFile("csv");
  static readonly exportDocx = GroupReportsController.exportFile("docx");
}
