import {
  startGroupReport,
  groupReportProgress,
} from "../shared/groupReports.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import moment from "moment";
import sanitizeFilename from "sanitize-filename";
import { type ApiHandler } from "../../httpTypes.js";
import export_utilsModule from "../../utils/export_utils.cjs";
const { getExportFileDataForGroup } = export_utilsModule;
import docx_utilsModule from "../../utils/docx_utils.cjs";
const { exportGroupToDocx } = docx_utilsModule;

export class GroupReportsController {
  static readonly start = startGroupReport(false);
  static readonly progress = groupReportProgress(false);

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
