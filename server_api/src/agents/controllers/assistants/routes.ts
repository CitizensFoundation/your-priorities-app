import type { AssistantReportController } from "./AssistantReportController.js";
import type { AssistantWorkflowController } from "./AssistantWorkflowController.js";
import type { AssistantConfigurationController } from "./AssistantConfigurationController.js";
import type { ConversationController } from "./ConversationController.js";
import type { AssistantMemoryController } from "./AssistantMemoryController.js";
import type { AssistantSessionController } from "./AssistantSessionController.js";
import auth from "../../../authorization.cjs";
import type express from "express";

interface Actions {
  reports: AssistantReportController;
  workflows: AssistantWorkflowController;
  configuration: AssistantConfigurationController;
  conversations: ConversationController;
  memory: AssistantMemoryController;
  sessions: AssistantSessionController;
}

export function registerAssistantRoutes(
  router: express.Router,
  {
    reports,
    workflows,
    configuration,
    conversations,
    memory,
    sessions,
  }: Actions,
) {
  router.put(
    "/:domainId/chat",
    auth.can("view domain"),
    sessions.sendChatMessage,
  );

  router.post(
    "/:domainId/voice",
    auth.can("view domain"),
    sessions.startVoiceSession,
  );

  router.get("/:domainId/memory", auth.can("view domain"), memory.getMemory);

  router.delete(
    "/:domainId/chatlog",
    auth.can("view domain"),
    memory.clearChatLog,
  );

  router.put(
    "/:domainId/updateAssistantMemoryLoginStatus",
    auth.can("view domain"),
    auth.isLoggedInNoAnonymousCheck,
    memory.updateAssistantMemoryLoginStatus,
  );

  router.put(
    "/:domainId/:subscriptionId/submitAgentConfiguration",
    auth.can("view domain"),
    auth.isLoggedInNoAnonymousCheck,
    configuration.submitAgentConfiguration,
  );

  router.get(
    "/:domainId/:subscriptionId/getConfigurationAnswers",
    auth.can("view domain"),
    auth.isLoggedInNoAnonymousCheck,
    configuration.getAgentConfigurationAnswers,
  );

  router.get(
    "/:groupId/:runId/updatedWorkflow",
    auth.can("view group"),
    auth.isLoggedInNoAnonymousCheck,
    workflows.getUpdatedWorkflow,
  );

  router.put(
    "/:groupId/:agentId/:runId/advanceOrStopWorkflow",
    auth.can("view group"),
    auth.isLoggedInNoAnonymousCheck,
    workflows.advanceOrStopCurrentWorkflowStep,
  );

  router.get(
    "/:domainId/:agentId/:runId/getDocxReport",
    auth.can("view domain"),
    auth.isLoggedInNoAnonymousCheck,
    reports.getDocxReport,
  );

  router.get(
    "/:domainId/workflowConversations/running",
    auth.can("view domain"),
    auth.isLoggedInNoAnonymousCheck,
    conversations.getRunningWorkflowConversations,
  );
  router.get(
    "/:domainId/workflowConversations/all",
    auth.can("view domain"),
    auth.isLoggedInNoAnonymousCheck,
    conversations.getAllWorkflowConversations,
  );
  router.put(
    "/:domainId/workflowConversations/connect",
    auth.can("view domain"),
    auth.isLoggedInNoAnonymousCheck,
    conversations.connectToWorkflowConversation,
  );
}
