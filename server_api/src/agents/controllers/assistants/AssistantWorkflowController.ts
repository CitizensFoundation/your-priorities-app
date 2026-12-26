import type express from "express";
import log from "../../../utils/loggerTs.js";
import {
  type AssistantAccessService,
  type AssistantRunTransitionStatus,
  parsePositiveInteger,
} from "../../services/assistantAccessService.js";
import { requireUser, type YpRequest } from "../../../httpTypes.js";

export class AssistantWorkflowController {
  constructor(
    private readonly assistantAccessService: AssistantAccessService,
  ) {}
  advanceOrStopCurrentWorkflowStep = async (
    req: YpRequest,
    res: express.Response,
  ): Promise<void> => {
    const groupId = parsePositiveInteger(req.params.groupId);
    const agentId = parsePositiveInteger(req.params.agentId);
    const runId = parsePositiveInteger(req.params.runId);
    const expectedCurrentStepIndex = Number(req.body.currentWorkflowStepIndex);
    const status = req.body.status as AssistantRunTransitionStatus;

    if (
      !groupId ||
      !agentId ||
      !runId ||
      !Number.isSafeInteger(expectedCurrentStepIndex) ||
      expectedCurrentStepIndex < 0 ||
      (status !== "completed" && status !== "failed")
    ) {
      res.status(400).json({ error: "Invalid workflow transition request" });
      return;
    }

    if (!requireUser(req, res)) return;
    try {
      const result = await this.assistantAccessService.transitionOwnedRun({
        userId: req.user.id,
        runId,
        groupId,
        agentId,
        expectedCurrentStepIndex,
        status,
      });
      if (result.outcome === "not_found") {
        res.sendStatus(404);
        return;
      }
      if (result.outcome === "conflict") {
        res.status(409).json({ error: "Workflow step has already changed" });
        return;
      }
      res.status(200).json({
        workflow: result.workflow,
        status: result.status,
      });
    } catch (error) {
      log.error("Error advancing or stopping workflow:", error);
      res.sendStatus(500);
    }
  };

  getUpdatedWorkflow = async (
    req: YpRequest,
    res: express.Response,
  ): Promise<void> => {
    const userId = req.user?.id;

    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    try {
      const groupId = parsePositiveInteger(req.params.groupId);
      const runId = parsePositiveInteger(req.params.runId);
      if (!groupId || !runId) {
        res.status(400).json({ error: "Invalid request parameters" });
        return;
      }

      const agentRun = await this.assistantAccessService.getOwnedRun({
        userId,
        runId,
        groupId,
      });
      if (!agentRun) {
        res.sendStatus(404);
        return;
      }
      res.send({ workflow: agentRun.workflow, status: agentRun.status });
    } catch (error) {
      log.error("Error getting updated workflow:", error);
      res.sendStatus(500);
    }
  };
}
