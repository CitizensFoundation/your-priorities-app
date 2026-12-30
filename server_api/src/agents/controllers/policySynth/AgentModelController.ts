import type express from "express";
import type { AgentManager } from "@policysynth/agents/operations/agentManager.js";
import log from "../../../utils/loggerTs.js";
import type { YpRequest } from "../../../httpTypes.js";

export class AgentModelController {
  constructor(private readonly agentManager: AgentManager) {}
  getAgentAiModels = async (req: YpRequest, res: express.Response) => {
    try {
      const aiModels = await this.agentManager.getAgentAiModels(
        parseInt(req.params.id),
      );
      res.json(aiModels);
    } catch (error) {
      log.error("Error fetching agent AI models:", error);
      res.status(500).send("Internal Server Error");
    }
  };

  removeAgentAiModel = async (req: YpRequest, res: express.Response) => {
    try {
      await this.agentManager.removeAgentAiModel(
        parseInt(req.params.agentId),
        parseInt(req.params.modelId),
      );
      res.json({ message: "AI model removed successfully" });
    } catch (error) {
      log.error("Error removing agent AI model:", error);
      res.status(500).send("Internal Server Error");
    }
  };

  addAgentAiModel = async (req: YpRequest, res: express.Response) => {
    try {
      const { modelId, size } = req.body;
      await this.agentManager.addAgentAiModel(
        parseInt(req.params.agentId),
        modelId,
        size,
      );
      res.status(201).json({ message: "AI model added successfully" });
    } catch (error) {
      log.error("Error adding agent AI model:", error);
      res.status(500).send("Internal Server Error");
    }
  };
}
