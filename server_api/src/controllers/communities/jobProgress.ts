import type { ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import queue from "../../services/workers/queue.cjs";
import { ensureFraudDetectionEnabledForCommunity } from "./fraudDetection.js";

export function jobProgress(kind: "fraud" | "report"): ApiHandler {
  return async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    try {
      const communityId = parseInt(req.params.communityId);
      if (
        kind === "fraud" &&
        !(await ensureFraudDetectionEnabledForCommunity(
          req,
          res,
          communityId,
          "endorsement_fraud_action_status",
        ))
      )
        return;
      const job = await models.AcBackgroundJob.findByPk(req.params.jobId, {
        attributes: ["id", "progress", "error", "data", "internal_data"],
      });
      if (!job) return res.sendStatus(404);
      const metadata = job.internal_data;
      if (
        !metadata ||
        !("communityId" in metadata) ||
        !("userId" in metadata) ||
        Number(metadata.communityId) !== communityId ||
        Number(metadata.userId) !== req.user.id ||
        (kind === "fraud"
          ? !("idsToDelete" in metadata)
          : !("reportType" in metadata) ||
            (metadata.reportType !== "start-fraud-audit-report-generation" &&
              metadata.reportType !==
                "start-xls-users-community-report-generation"))
      )
        return res.sendStatus(403);
      if (
        kind === "report" &&
        "reportType" in metadata &&
        metadata.reportType === "start-fraud-audit-report-generation" &&
        !(await ensureFraudDetectionEnabledForCommunity(
          req,
          res,
          communityId,
          "report_creation_progress",
        ))
      )
        return;
      if (kind === "fraud" && job.progress === 100)
        queue.add(
          "process-fraud-action",
          { type: "delete-job", jobId: job.id },
          "critical",
          { delay: 30000 },
        );
      const { id, progress, error, data } = job;
      res.send({ id, progress, error, data });
    } catch (error) {
      log.error("Could not read community job progress", { kind, error });
      res.sendStatus(500);
    }
  };
}
