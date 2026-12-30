import type express from "express";
import log from "../../../utils/loggerTs.js";
import type { WorkflowConversationManager } from "../../managers/workflowConversationManager.js";
import { parsePositiveInteger } from "../../services/assistantAccessService.js";
import type { YpRequest } from "../../../httpTypes.js";

export class ConversationController {
  constructor(
    private readonly workflowConversationManager: WorkflowConversationManager,
  ) {}
  getRunningWorkflowConversations = async (
    req: YpRequest,
    res: express.Response,
  ): Promise<void> => {
    if (!req.user || !req.user.id) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    try {
      const workflows =
        await this.workflowConversationManager.getRunningWorkflowConversationsForUser(
          req.user.id,
        );
      res.status(200).json({
        success: true,
        data: { workflows },
        message: "Running workflows retrieved successfully",
      });
    } catch (error) {
      log.error("Error retrieving running workflows:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };

  getAllWorkflowConversations = async (
    req: YpRequest,
    res: express.Response,
  ): Promise<void> => {
    if (!req.user || !req.user.id) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    try {
      const workflows =
        await this.workflowConversationManager.getWorkflowConversationsForUser(
          req.user.id,
        );
      res.status(200).json({
        success: true,
        data: { workflows },
        message: "All workflows retrieved successfully",
      });
    } catch (error) {
      log.error("Error retrieving all workflows:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };

  connectToWorkflowConversation = async (
    req: YpRequest,
    res: express.Response,
  ): Promise<void> => {
    if (!req.user || !req.user.id) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    try {
      const { workflowConversationId, connectionData } = req.body;
      const parsedWorkflowConversationId = parsePositiveInteger(
        workflowConversationId,
      );
      if (
        !parsedWorkflowConversationId ||
        (connectionData !== undefined &&
          (typeof connectionData !== "object" ||
            connectionData === null ||
            Array.isArray(connectionData)))
      ) {
        res.status(400).json({ error: "Invalid workflow connection request" });
        return;
      }
      const updatedWorkflowConversation =
        await this.workflowConversationManager.connectToWorkflowConversation(
          parsedWorkflowConversationId,
          req.user.id,
          connectionData || {},
        );
      if (!updatedWorkflowConversation) {
        res.sendStatus(404);
        return;
      }
      res.status(200).json({
        success: true,
        data: updatedWorkflowConversation,
        message: `Connected to workflow conversation ${parsedWorkflowConversationId} successfully`,
      });
    } catch (error) {
      log.error("Error connecting to workflow conversation:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };
}
