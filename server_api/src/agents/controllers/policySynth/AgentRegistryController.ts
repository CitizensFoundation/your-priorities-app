import type express from "express";
import type { AgentRegistryManager } from "@policysynth/agents/operations/agentRegistryManager.js";
import { PsAiModel } from "@policysynth/agents/dbModels/aiModel.js";
import log from "../../../utils/loggerTs.js";
import { requireUser, type YpRequest } from "../../../httpTypes.js";

export class AgentRegistryController {
  constructor(private readonly agentRegistryManager: AgentRegistryManager) {}
  getActiveAiModels = async (_req: YpRequest, res: express.Response) => {
    try {
      const activeAiModels = await PsAiModel.findAll({
        where: { "configuration.active": true },
      });

      res.json(activeAiModels);
    } catch (error) {
      log.error("Error fetching active AI models:", error);
      res.status(500).send("Internal Server Error");
    }
  };

  getActiveAgentClasses = async (req: YpRequest, res: express.Response) => {
    if (!requireUser(req, res)) return;
    try {
      const activeAgentClasses =
        await this.agentRegistryManager.getActiveAgentClasses(req.user.id);
      res.json(activeAgentClasses);
    } catch (error) {
      log.error("Error fetching active agent classes:", error);
      if (error instanceof Error) {
        res.status(500).send(`Internal Server Error: ${error.message}`);
      } else {
        res.status(500).send("Internal Server Error");
      }
    }
  };

  getActiveConnectorClasses = async (req: YpRequest, res: express.Response) => {
    if (!requireUser(req, res)) return;
    try {
      const activeConnectorClasses =
        await this.agentRegistryManager.getActiveConnectorClasses(req.user.id);
      res.json(activeConnectorClasses);
    } catch (error) {
      log.error("Error fetching active connector classes:", error);
      res.status(500).send("Internal Server Error");
    }
  };
}
