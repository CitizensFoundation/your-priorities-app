import type express from "express";
import type { AgentQueueManager } from "@policysynth/agents/operations/agentQueueManager.js";
import log from "../../../utils/loggerTs.js";
import type { YpRequest } from "../../../httpTypes.js";

export class AgentProcessingController {
  constructor(private readonly agentQueueManager: AgentQueueManager) {}
  controlAgent = async (req: YpRequest, res: express.Response) => {
    const agentId = parseInt(req.params.id);
    const action = req.body.action;

    try {
      const message = await this.agentQueueManager.controlAgent(
        agentId,
        action,
      );
      if (action === "start") {
        await this.agentQueueManager.clearAgentStatusMessages(agentId);
        log.debug(`Cleared status messages for agent ${agentId}`);
      }
      res.json({ message });
    } catch (error) {
      log.error(`Error ${action}ing agent:`, error);
      if (error instanceof Error) {
        res.status(500).json({
          error: error.message,
        });
      } else {
        res.status(500).json({ error: "An unexpected error occurred" });
      }
    }
  };

  getAgentStatus = async (req: YpRequest, res: express.Response) => {
    const agentId = parseInt(req.params.id);

    try {
      const status = await this.agentQueueManager.getAgentStatus(agentId);
      if (status) {
        res.json(status);
      } else {
        res.status(404).send("Agent status not found");
      }
    } catch (error) {
      log.error("Error getting agent status:", error);
      res.status(500).send("Internal Server Error");
    }
  };

  updateAgentStatus = async (req: YpRequest, res: express.Response) => {
    const agentId = parseInt(req.params.id);
    const { state, details } = req.body;

    try {
      const success = await this.agentQueueManager.updateAgentStatus(
        agentId,
        state,
        details,
      );
      if (success) {
        res.json({ message: "Agent status updated successfully" });
      } else {
        res.status(404).send("Agent not found");
      }
    } catch (error) {
      log.error("Error updating agent status:", error);
      res.status(500).send("Internal Server Error");
    }
  };

  startAgentProcessing = async (req: YpRequest, res: express.Response) => {
    const agentId = parseInt(req.params.id);

    try {
      const success =
        await this.agentQueueManager.startAgentProcessing(agentId);
      if (success) {
        res.json({ message: "Agent processing started successfully" });
      } else {
        res.status(404).send("Agent not found");
      }
    } catch (error) {
      log.error("Error starting agent processing:", error);
      res.status(500).send("Internal Server Error");
    }
  };

  pauseAgentProcessing = async (req: YpRequest, res: express.Response) => {
    const agentId = parseInt(req.params.id);

    try {
      const success =
        await this.agentQueueManager.pauseAgentProcessing(agentId);
      if (success) {
        res.json({ message: "Agent processing paused successfully" });
      } else {
        res.status(404).send("Agent not found");
      }
    } catch (error) {
      log.error("Error pausing agent processing:", error);
      res.status(500).send("Internal Server Error");
    }
  };
}
