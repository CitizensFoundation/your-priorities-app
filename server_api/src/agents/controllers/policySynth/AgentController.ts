import type express from "express";
import type { AgentManager } from "@policysynth/agents/operations/agentManager.js";
import type { AgentConnectorManager } from "@policysynth/agents/operations/agentConnectorManager.js";
import log from "../../../utils/loggerTs.js";
import { PsAgent } from "@policysynth/agents/dbModels/agent.js";
import { requireUser, type YpRequest } from "../../../httpTypes.js";

export class AgentController {
  constructor(
    private readonly agentManager: AgentManager,
    private readonly agentConnectorManager: AgentConnectorManager,
  ) {}
  getAgent = async (req: YpRequest, res: express.Response) => {
    try {
      const agent = await this.agentManager.getAgent(req.params.groupId);
      res.json(agent);
    } catch (error) {
      log.error("Error in getAgent:", error);
      res.status(500).send("Internal Server Error");
      return;
    }
  };

  updateNodeConfiguration = async (req: YpRequest, res: express.Response) => {
    const nodeType = req.params.nodeType as "agent" | "connector";
    const nodeId = parseInt(req.params.nodeId);
    const updatedConfig = req.body;

    try {
      if (nodeType === "agent") {
        await this.agentManager.updateAgentConfiguration(nodeId, updatedConfig);
      } else if (nodeType === "connector") {
        await this.agentConnectorManager.updateConnectorConfiguration(
          nodeId,
          updatedConfig,
        );
      } else {
        res.status(400).send("Invalid node type");
        return;
      }

      res.json({ message: `${nodeType} configuration updated successfully` });
    } catch (error) {
      log.error(`Error updating ${nodeType} configuration:`, error);
      res.status(500).send("Internal Server Error");
      return;
    }
  };

  createAgent = async (req: YpRequest, res: express.Response) => {
    const { name, agentClassId, aiModels, parentAgentId } = req.body;

    if (!requireUser(req, res)) return;
    try {
      const createdAgent = await this.agentManager.createAgent(
        name,
        agentClassId,
        aiModels,
        parseInt(req.params.groupId),
        req.user.id,
        parentAgentId,
      );
      res.status(201).json(createdAgent);
    } catch (error) {
      log.error("Error creating agent:", error);
      if (error instanceof Error) {
        res.status(400).send(error.message);
      } else {
        res.status(500).send("Internal Server Error");
      }
    }
  };

  private async recursiveDeleteAgent(agentId: number): Promise<void> {
    const agent = await PsAgent.findByPk(agentId, {
      include: [{ model: PsAgent, as: "SubAgents" }],
    });
    if (!agent) return;
    if (agent.SubAgents) {
      for (const sub of agent.SubAgents) {
        await this.recursiveDeleteAgent(sub.id);
      }
    }
    await agent.destroy();
  }

  deleteAgent = async (req: YpRequest, res: express.Response) => {
    try {
      const agentId = parseInt(req.params.agentId);
      await this.recursiveDeleteAgent(agentId);
      res.json({ message: "Agent deleted" });
    } catch (error) {
      log.error("Error deleting agent:", error);
      if (error instanceof Error) {
        res.status(500).json({
          error: error.message,
        });
      } else {
        res.status(500).json({ error: "An unexpected error occurred" });
      }
    }
  };
}
