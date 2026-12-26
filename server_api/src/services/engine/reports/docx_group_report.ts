import { exportGroupToDocx } from "../../../utils/docx_utils.js";
import { targetId } from "../content/target.js";
import type { ReportBuilder } from "./commonUtils.js";
import { reportGroup } from "./reportRows.js";
import { groupReport } from "./groupReport.js";
import { reportName } from "./workbook.js";

export const createDocxReport: ReportBuilder = async (job) => {
  const group = await reportGroup(targetId(job.groupId, "groupId"));
  const report = await groupReport(group, {
    jobId: job.jobId,
    translateLanguage: job.translateLanguage,
  });
  const filename = reportName(
    `Ideas_and_Points_Group_Export_${group.community_id}_${group.id}`,
    group.name,
    job.jobId,
    "docx",
  );
  return { filename, folder: "docx", data: await exportGroupToDocx(report) };
};
