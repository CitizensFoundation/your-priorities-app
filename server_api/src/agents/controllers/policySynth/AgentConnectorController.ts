import type express from "express";
import type { AgentConnectorManager } from "@policysynth/agents/operations/agentConnectorManager.js";
import log from "../../../utils/loggerTs.js";
import { requireUser, type YpRequest } from "../../../httpTypes.js";

export class AgentConnectorController {
  constructor(private readonly agentConnectorManager: AgentConnectorManager) {}
  addExistingConnector = async (req: YpRequest, res: express.Response) => {
    const { groupId, agentId } = req.params;
    const { connectorId } = req.body;

    let type: "input" | "output";
    if (req.path.includes("/inputConnectors/")) {
      type = "input";
    } else if (req.path.includes("/outputConnectors/")) {
      type = "output";
    } else {
      // This case should ideally not be reached if routes are set up correctly
      res.status(400).send("Could not determine connector type from path");
      return;
    }

    if (!groupId || !agentId || !connectorId) {
      res
        .status(400)
        .send(
          "Group ID, agent ID and connector ID (input/output) are required",
        );
      return;
    }

    try {
      await this.agentConnectorManager.addExistingConnector(
        parseInt(groupId),
        parseInt(agentId),
        parseInt(connectorId),
        type,
      );
      res.status(200).json({
        message: `Existing ${connectorId} connector added successfully`,
      });
    } catch (error) {
      log.error(`Error adding existing ${connectorId} connector:`, error);
      if (error instanceof Error) {
        res.status(500).json({
          error: error.message,
        });
      } else {
        res.status(500).json({ error: "An unexpected error occurred" });
      }
    }
  };

  createInputConnector = async (req: YpRequest, res: express.Response) => {
    return this.createConnector(req, res, "input");
  };

  createOutputConnector = async (req: YpRequest, res: express.Response) => {
    return this.createConnector(req, res, "output");
  };

  private createConnector = async (
    req: YpRequest,
    res: express.Response,
    type: "input" | "output",
  ) => {
    const { agentId } = req.params;
    const { connectorClassId, name } = req.body;

    if (!agentId || !connectorClassId || !name || !type) {
      return res
        .status(400)
        .send(
          "Agent ID, connector class ID, name, and type (input/output) are required",
        );
    }

    if (!requireUser(req, res)) return;
    try {
      const createdConnector = await this.agentConnectorManager.createConnector(
        parseInt(agentId),
        connectorClassId,
        req.user.id,
        name,
        type,
      );
      res.status(201).json(createdConnector);
    } catch (error) {
      log.error(`Error creating ${type} connector:`, error);
      res.status(500).send("Internal Server Error");
    }
  };
}
