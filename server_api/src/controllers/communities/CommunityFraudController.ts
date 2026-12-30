import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import queue from "../../services/workers/queue.cjs";
import { type ApiHandler, userSummary } from "../../httpTypes.js";
import {
  validateFraudActionRequest,
  isActionType,
} from "../../services/engine/moderation/fraud/FraudRequestValidation.js";
import { jobProgress } from "./jobProgress.js";
import { ensureFraudDetectionEnabledForCommunity } from "./fraudDetection.js";

export class CommunityFraudController {
  static readonly start: ApiHandler = async function (req, res) {
    try {
      const communityId = parseInt(req.params.communityId);

      if (
        !(await ensureFraudDetectionEnabledForCommunity(
          req,
          res,
          communityId,
          "start_endorsement_fraud_action",
        ))
      ) {
        return;
      }

      if (!req.user) return res.sendStatus(401);
      const { type, selectedMethod, collectionType } = req.params;
      const validation = validateFraudActionRequest({
        type,
        selectedMethod,
        collectionType,
        idsToDelete: req.body.idsToDelete,
      });
      if (validation.error || !isActionType(type))
        return res.status(400).send({ error: validation.error });
      const userId = req.user.id;
      const { id: jobId } = await models.AcBackgroundJob.createJobAsync(
        {},
        {
          idsToDelete: validation.idsToDelete,
          communityId,
          userId,
          type,
          collectionType,
          selectedMethod,
        },
      );
      queue.add(
        "process-fraud-action",
        { type, collectionType, selectedMethod, userId, jobId, communityId },
        "critical",
      );
      res.send({ jobId });
    } catch (error) {
      log.error("Could not start fraud action", { error });
      res.sendStatus(500);
    }
  };
  static readonly progress = jobProgress("fraud");
  static readonly audits: ApiHandler = async function (req, res) {
    try {
      const communityId = parseInt(req.params.communityId);
      if (
        !(await ensureFraudDetectionEnabledForCommunity(
          req,
          res,
          communityId,
          "getFraudAudits",
        ))
      ) {
        return;
      }

      const community = await models.Community.findOne({
        where: {
          id: communityId,
        },
        attributes: ["data"],
      });

      if (community) {
        if (community.data) {
          res.send(community.data.fraudDeletionsAuditLogs);
        } else {
          res.send(null);
        }
      } else {
        res.sendStatus(404);
      }
    } catch (error) {
      log.error("Could not get backgroundJob", {
        err: error,
        context: "endorsement_fraud_action_status",
        user: toJson(userSummary(req.user)),
      });
      res.sendStatus(500);
    }
  };
}
