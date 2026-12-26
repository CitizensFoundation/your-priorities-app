import { worker, unknownJob } from "./handler.js";
import { completed } from "../../utils/callback.js";
import { createReport } from "../engine/reports/commonUtils.js";
import { exportChoiceVotes } from "../engine/reports/xlsAllOurIdeasExport.js";
import { createFraudAuditReport } from "../engine/moderation/fraud/CreateFraudAuditReport.js";
import community from "../engine/reports/xls_community_users_report.cjs";
import docx from "../engine/reports/docx_group_report.cjs";
import xls from "../engine/reports/xls_group_report.cjs";

export default worker<"process-reports">(async (job) => {
  switch (job.type) {
    case "start-aoi-xls-report-generation":
      return createReport(job, exportChoiceVotes);
    case "start-fraud-audit-report-generation":
      return createReport(job, createFraudAuditReport);
    case "start-xls-users-community-report-generation":
      return completed((done) =>
        community.createXlsCommunityUsersReport(job, done),
      );
    case "start-docx-report-generation":
      return completed((done) => docx.createDocxReport(job, done));
    case "start-xls-report-generation":
      return completed((done) => xls.createXlsReport(job, done));
    default:
      return unknownJob(job);
  }
});
