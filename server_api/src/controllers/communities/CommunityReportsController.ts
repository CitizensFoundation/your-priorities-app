import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { jobProgress } from "./jobProgress.js";
import type { ReportJob } from "../../services/workers/jobTypes.js";
import queue from "../../services/workers/queue.cjs";
import { type ApiHandler } from "../../httpTypes.js";
import { ensureFraudDetectionEnabledForCommunity } from "./fraudDetection.js";

export class CommunityReportsController {
  static readonly start: ApiHandler = async function (req, res) {
    try {
      const communityId = parseInt(req.params.communityId);
      let reportType: ReportJob["type"] | undefined;
      if (req.params.type === "usersxls") {
        reportType = "start-xls-users-community-report-generation";
      } else if (req.params.type === "fraudAuditReport") {
        reportType = "start-fraud-audit-report-generation";
      }

      if (!reportType) {
        res.sendStatus(400);
        return;
      }

      if (
        req.params.type === "fraudAuditReport" &&
        !(await ensureFraudDetectionEnabledForCommunity(
          req,
          res,
          communityId,
          "start_report_creation",
        ))
      ) {
        return;
      }

      if (!req.user) return res.sendStatus(401);
      const userId = req.user.id;
      const { id: jobId } = await models.AcBackgroundJob.createJobAsync(
        {},
        { communityId, userId, reportType },
      );
      const { translateLanguage } = req.query;
      queue.add(
        "process-reports",
        {
          type: reportType,
          userId,
          exportType: req.params.type,
          fileEnding: req.params.fileEnding || "xlsx",
          translateLanguage:
            typeof translateLanguage === "string"
              ? translateLanguage
              : undefined,
          selectedFraudAuditId: req.body?.selectedFraudAuditId,
          jobId,
          communityId,
        },
        "critical",
      );
      res.send({ jobId });
    } catch (error) {
      log.error("Could not start report", { error });
      res.sendStatus(500);
    }
  };
  static readonly progress = jobProgress("report");
}
