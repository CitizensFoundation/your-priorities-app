import type express from "express";
import type { SubscriptionManager } from "../../managers/subscriptionManager.js";
import type WebSocket from "ws";
import log from "../../../utils/loggerTs.js";
import { requireUser, type YpRequest } from "../../../httpTypes.js";

export class SubscriptionRunController {
  constructor(
    private readonly subscriptionManager: SubscriptionManager,
    private readonly wsClients: Map<string, WebSocket>,
  ) {}
  startAgentRun = async (req: YpRequest, res: express.Response) => {
    if (!requireUser(req, res)) return;
    try {
      const subscriptionId = parseInt(req.params.subscriptionId);
      const wsClientId = req.body.wsClientId;
      const { agentRun, subscription } =
        await this.subscriptionManager.startAgentRun(
          subscriptionId,
          this.wsClients,
          wsClientId,
          req.user,
        );

      res.status(201).json({ agentRun, subscription });
    } catch (error) {
      log.error("Error starting agent run:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };

  stopAgentRun = async (req: YpRequest, res: express.Response) => {
    try {
      if (!requireUser(req, res)) return;
      const agentProductRunId = parseInt(req.body.agentProductRunId);

      await this.subscriptionManager.stopAgentRun(agentProductRunId);
      res.status(200).json({ message: "Agent run stopped successfully" });
    } catch (error) {
      log.error("Error stopping agent run:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };
}
