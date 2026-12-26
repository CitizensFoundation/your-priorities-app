import models from "../../models/index.cjs";
import type { ReportJob } from "../../services/workers/jobTypes.js";
import queue from "../../services/workers/queue.cjs";
import { action } from "./action.js";

const groupTypes = [
  "start-docx-report-generation",
  "start-xls-report-generation",
] as const;
const aoiType = "start-aoi-xls-report-generation";

export function startGroupReport(aoi: boolean) {
  return action("Group", "start report", async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    const { groupId, type: exportType } = req.params;
    const reportType: ReportJob["type"] | undefined = aoi
      ? aoiType
      : exportType === "docx"
        ? groupTypes[0]
        : exportType === "xls"
          ? groupTypes[1]
          : undefined;
    if (!reportType) return res.sendStatus(400);
    let questionId: string | undefined;
    if (aoi) {
      const group = await models.Group.findByPk(groupId, {
        attributes: ["id", "configuration"],
      });
      const configured = group?.configuration?.allOurIdeas?.earl?.question_id;
      if (!configured || String(configured) !== req.query.questionId)
        return res.sendStatus(400);
      questionId = String(configured);
    }
    const userId = req.user.id;
    const { id: jobId } = await models.AcBackgroundJob.createJobAsync(
      {},
      { userId, groupId: Number(groupId), reportType, questionId },
    );
    queue.add(
      "process-reports",
      {
        type: reportType,
        jobId,
        userId,
        groupId,
        exportType,
        ...(aoi && { questionId, fileEnding: "xlsx" }),
        translateLanguage:
          typeof req.query.translateLanguage === "string"
            ? req.query.translateLanguage
            : undefined,
      },
      "critical",
    );
    res.send({ jobId });
  });
}

export function groupReportProgress(aoi: boolean) {
  const allowed: readonly string[] = aoi ? [aoiType] : groupTypes;
  return action("Group", "report progress", async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    const job = await models.AcBackgroundJob.findByPk(req.params.jobId, {
      attributes: ["id", "progress", "error", "data", "internal_data"],
    });
    if (!job) return res.sendStatus(404);
    const metadata = job.internal_data;
    if (
      !metadata ||
      !("groupId" in metadata) ||
      Number(metadata.groupId) !== Number(req.params.groupId) ||
      !("userId" in metadata) ||
      Number(metadata.userId) !== req.user.id ||
      !("reportType" in metadata) ||
      typeof metadata.reportType !== "string" ||
      !allowed.includes(metadata.reportType)
    )
      return res.sendStatus(403);
    const { id, progress, data, error } = job;
    res.send({ id, progress, data, error });
  });
}
