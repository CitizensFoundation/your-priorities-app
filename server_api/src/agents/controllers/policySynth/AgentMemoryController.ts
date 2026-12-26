import type express from "express";
import type { AgentManager } from "@policysynth/agents/operations/agentManager.js";
import log from "../../../utils/loggerTs.js";
import type { YpRequest } from "../../../httpTypes.js";

export class AgentMemoryController {
  constructor(private readonly agentManager: AgentManager) {}
  replaceAgentMemory = async (req: YpRequest, res: express.Response) => {
    try {
      const { groupId, agentId } = req.params;
      const memory = req.body;

      log.info(
        `Attempting to replace memory for agent ${agentId} in group ${groupId}`,
      );

      if (!memory || Object.keys(memory).length === 0) {
        log.info(`Received empty memory for agent ${agentId}`);
        res.status(400).json({ error: "Cannot save empty memory" });
        return;
      }

      try {
        JSON.parse(JSON.stringify(memory));
      } catch (jsonError) {
        log.info(`Received invalid JSON for agent ${agentId}`);
        res.status(400).json({ error: "Invalid JSON format for memory" });
        return;
      }

      const memoryKey = await this.agentManager.getSubAgentMemoryKey(
        groupId,
        parseInt(agentId),
      );

      if (!memoryKey) {
        log.info(`Memory key not found for agent ${agentId}`);
        res
          .status(404)
          .json({ error: "Memory key not found for the specified agent" });
        return;
      }

      log.info(`Memory key found: ${memoryKey}`);

      await req.redisClient.set(memoryKey, JSON.stringify(memory));

      log.info(`Memory contents replaced successfully`);

      res.json({ message: "Memory replaced successfully" });
    } catch (error) {
      log.error("Error replacing agent memory:", error);
      if (error instanceof Error) {
        res.status(500).json({
          error: error.message,
        });
      } else {
        res.status(500).json({ error: "An unexpected error occurred" });
      }
      return;
    }
  };

  getAgentMemory = async (req: YpRequest, res: express.Response) => {
    try {
      const { groupId, agentId } = req.params;
      log.info(
        `Attempting to get memory for agent ${agentId} in group ${groupId}`,
      );

      const memoryKey = await this.agentManager.getSubAgentMemoryKey(
        groupId,
        parseInt(agentId),
      );

      if (!memoryKey) {
        log.info(`Memory key not found for agent ${agentId}`);
        res
          .status(404)
          .json({ error: "Memory key not found for the specified agent" });
        return;
      }

      log.info(`Memory key found: ${memoryKey}`);

      const memoryContents = await req.redisClient.get(memoryKey);

      if (!memoryContents) {
        log.info(`Memory contents not found for key ${memoryKey}`);
        res.status(404).json({ error: "Memory contents not found" });
        return;
      }

      log.info(`Memory contents retrieved successfully`);

      const parsedMemoryContents = JSON.parse(memoryContents);

      res.json(parsedMemoryContents);
    } catch (error) {
      log.error("Error retrieving agent memory:", error);
      if (error instanceof Error) {
        res.status(500).json({
          error: error.message,
        });
      } else {
        res.status(500).json({ error: "An unexpected error occurred" });
      }
      return;
    }
  };
}
