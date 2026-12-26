import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import { action } from "../shared/action.js";

export class ReportController {
  static readonly getXlsExportProgress = action(
    "AOI",
    "report progress",
    async (req, res) => {
      res.send(
        await models.AcBackgroundJob.findByPk(req.params.jobId, {
          attributes: ["id", "progress", "error", "data"],
        }),
      );
    },
  );

  static readonly exportXls = action(
    "AOI",
    "start report",
    async (req, res) => {
      if (!req.user) return res.sendStatus(401);
      const job = await models.AcBackgroundJob.createJobAsync({}, {});
      const { questionId, translateLanguage } = req.query;
      queue.add(
        "process-reports",
        {
          type: "start-aoi-xls-report-generation",
          userId: req.user.id,
          jobId: job.id,
          questionId: typeof questionId === "string" ? questionId : undefined,
          exportType: req.params.type,
          fileEnding: req.params.fileEnding || "xlsx",
          translateLanguage:
            typeof translateLanguage === "string"
              ? translateLanguage
              : undefined,
          selectedFraudAuditId: req.body.selectedFraudAuditId,
          communityId: req.params.communityId,
        },
        "critical",
      );
      res.send({ jobId: job.id });
    },
  );
}
