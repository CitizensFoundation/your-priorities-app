import express from "express";
import type WebSocket from "ws";
import log from "../../utils/loggerTs.js";
import { YpAgentAssistant } from "../assistants/agentAssistant.js";
import { YpAgentProductBundle } from "../models/agentProductBundle.js";
import { YpAgentProductRun } from "../models/agentProductRun.js";
import { YpAgentProduct } from "../models/agentProduct.js";
import { YpAgentProductBoosterPurchase } from "../models/agentProductBoosterPurchase.js";
import { YpSubscription } from "../models/subscription.js";
import { YpSubscriptionPlan } from "../models/subscriptionPlan.js";
import { YpSubscriptionUser } from "../models/subscriptionUser.js";
import { YpDiscount } from "../models/discount.js";
import { sequelize } from "@policysynth/agents/dbModels/index.js";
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

const models: Models = {
  YpAgentProduct,
  YpAgentProductBundle,
  YpAgentProductBoosterPurchase,
  YpAgentProductRun,
  YpSubscription,
  YpSubscriptionPlan,
  YpSubscriptionUser,
  YpDiscount,
};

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
    void this.initializeModels();
  }
  initializeModels = async () => {
    try {
      log.info(`All Models Loaded Init`);

      // Call associate method to set up associations
      for (const modelName of Object.keys(models)) {
        if (models[modelName].associate) {
          await models[modelName].associate(sequelize.models);
        }
      }

      log.info("All agentmodels initialized successfully.");
    } catch (error) {
      log.error("Error initializing models:", error);
      process.exit(1);
    }
  };
}
