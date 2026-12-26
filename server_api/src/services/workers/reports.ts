import { worker, unknownJob } from "./handler.js";
import { createReport } from "../engine/reports/commonUtils.js";
import { exportChoiceVotes } from "../engine/reports/xlsAllOurIdeasExport.js";
import { createFraudAuditReport } from "../engine/moderation/fraud/CreateFraudAuditReport.js";
import { createXlsCommunityUsersReport } from "../engine/reports/xls_community_users_report.js";
import { createDocxReport } from "../engine/reports/docx_group_report.js";
import { createXlsReport } from "../engine/reports/xls_group_report.js";

export default worker<"process-reports">(async (job) => {
  switch (job.type) {
    case "start-aoi-xls-report-generation":
      return createReport(job, exportChoiceVotes);
    case "start-fraud-audit-report-generation":
      return createReport(job, createFraudAuditReport);
    case "start-xls-users-community-report-generation":
      return createReport(job, createXlsCommunityUsersReport);
    case "start-docx-report-generation":
      return createReport(job, createDocxReport);
    case "start-xls-report-generation":
      return createReport(job, createXlsReport);
    default:
      return unknownJob(job);
  }
});
