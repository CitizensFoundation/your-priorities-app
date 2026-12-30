import {
  startGroupReport,
  groupReportProgress,
} from "../shared/groupReports.js";
import log from "../../utils/loggerTs.js";
import moment from "moment";
import sanitizeFilename from "sanitize-filename";
import { type ApiHandler } from "../../httpTypes.js";
import { getExportFileDataForGroup } from "../../utils/export_utils.js";
import { exportGroupToDocx } from "../../utils/docx_utils.js";
import { reportGroup } from "../../services/engine/reports/reportRows.js";
import { groupReport } from "../../services/engine/reports/groupReport.js";
import { EmptyResultError } from "sequelize";

export class GroupReportsController {
  static readonly start = startGroupReport(false);
  static readonly progress = groupReportProgress(false);

  private static exportFile(format: "csv" | "docx"): ApiHandler {
    return async (req, res) => {
      try {
        const group = await reportGroup(req.params.groupId);
        const hostname = req.ypDomain.domain_name;
        const translateLanguage =
          typeof req.query.translateLanguage === "string"
            ? req.query.translateLanguage
            : undefined;
        const data =
          format === "csv"
            ? await getExportFileDataForGroup(group, hostname)
            : await exportGroupToDocx(
                await groupReport(group, { hostname, translateLanguage }),
              );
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
        if (error instanceof EmptyResultError) return res.sendStatus(404);
        log.error("Could not export group", { error, format });
        res.sendStatus(500);
      }
    };
  }
  static readonly exportData = GroupReportsController.exportFile("csv");
  static readonly exportDocx = GroupReportsController.exportFile("docx");
}
