import express from "express";
import type WebSocket from "ws";
import { YpAgentAssistant } from "../assistants/agentAssistant.js";
import { AgentQueueManager } from "@policysynth/agents/operations/agentQueueManager.js";
import { WorkflowConversationManager } from "../managers/workflowConversationManager.js";
import { AssistantAccessService } from "../services/assistantAccessService.js";
import { AssistantReportController } from "./assistants/AssistantReportController.js";
import { AssistantWorkflowController } from "./assistants/AssistantWorkflowController.js";
import { AssistantConfigurationController } from "./assistants/AssistantConfigurationController.js";
import { ConversationController } from "./assistants/ConversationController.js";
import { AssistantMemoryController } from "./assistants/AssistantMemoryController.js";
import { AssistantSessionController } from "./assistants/AssistantSessionController.js";
import { registerAssistantRoutes } from "./assistants/routes.js";

export class AssistantController {
  readonly path = "/api/assistants";
  readonly router = express.Router();
  constructor(readonly wsClients: Map<string, WebSocket>) {
    const queue = new AgentQueueManager();
    const conversations = new WorkflowConversationManager();
    const access = new AssistantAccessService();
    const memory = new AssistantMemoryController();
    registerAssistantRoutes(this.router, {
      sessions: new AssistantSessionController(
        wsClients,
        memory,
        (...args) => new YpAgentAssistant(...args),
      ),
      memory,
      reports: new AssistantReportController(access, queue),
      workflows: new AssistantWorkflowController(access),
      configuration: new AssistantConfigurationController(access),
      conversations: new ConversationController(conversations),
    });
  }
}
