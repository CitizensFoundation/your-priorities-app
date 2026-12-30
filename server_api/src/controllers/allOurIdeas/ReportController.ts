import {
  startGroupReport,
  groupReportProgress,
} from "../shared/groupReports.js";

export class ReportController {
  static readonly exportXls = startGroupReport(true);
  static readonly getXlsExportProgress = groupReportProgress(true);
}
