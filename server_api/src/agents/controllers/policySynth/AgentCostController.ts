import type express from "express";
import type { AgentCostManager } from "@policysynth/agents/operations/agentCostsManager.js";
import log from "../../../utils/loggerTs.js";
import type { YpRequest } from "../../../httpTypes.js";

export class AgentCostController {
  constructor(private readonly agentCostManager: AgentCostManager) {}
  getAgentCosts = async (req: YpRequest, res: express.Response) => {
    try {
      const agentId = parseInt(req.params.id);
      const totalCosts = await this.agentCostManager.getAgentCosts(agentId);
      res.json(totalCosts);
    } catch (error) {
      log.error("Error calculating agent costs:", error);
      res.status(500).send("Internal Server Error");
    }
  };

  getAgentCostsDetail = async (req: YpRequest, res: express.Response) => {
    try {
      const agentId = parseInt(req.params.id);
      const costRows =
        await this.agentCostManager.getDetailedAgentCosts(agentId);
      res.json(costRows);
    } catch (error) {
      log.error("Error calculating agent costs detail:", error);
      res.status(500).send("Internal Server Error");
    }
  };
}
