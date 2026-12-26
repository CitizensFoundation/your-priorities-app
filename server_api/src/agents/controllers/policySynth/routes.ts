import type { AgentMemoryController } from "./AgentMemoryController.js";
import type { AgentConnectorController } from "./AgentConnectorController.js";
import type { AgentModelController } from "./AgentModelController.js";
import type { AgentRegistryController } from "./AgentRegistryController.js";
import type { AgentController } from "./AgentController.js";
import type { AgentProcessingController } from "./AgentProcessingController.js";
import type { AgentCostController } from "./AgentCostController.js";
import auth from "../../../authorization.cjs";
import type express from "express";

interface Actions {
  memory: AgentMemoryController;
  connectors: AgentConnectorController;
  models: AgentModelController;
  registry: AgentRegistryController;
  agents: AgentController;
  processing: AgentProcessingController;
  costs: AgentCostController;
}

export function registerAgentRoutes(
  router: express.Router,
  { memory, connectors, models, registry, agents, processing, costs }: Actions,
) {
  router.get("/:groupId", auth.can("view group"), agents.getAgent);
  router.put(
    "/:groupId/:agentId/:nodeType/:nodeId/configuration",
    auth.can("edit group"),
    agents.updateNodeConfiguration,
  );

  router.post(
    "/:groupId/:id/control",
    auth.can("edit group"),
    processing.controlAgent,
  );
  router.get(
    "/:groupId/:id/status",
    auth.can("view group"),
    processing.getAgentStatus,
  );
  router.get(
    "/:groupId/:id/costs",
    auth.can("view group"),
    costs.getAgentCosts,
  );
  router.get(
    "/:groupId/:id/costs/detail",
    auth.can("view group"),
    costs.getAgentCostsDetail,
  );
  router.get(
    "/:groupId/registry/agentClasses",
    auth.can("view group"),
    registry.getActiveAgentClasses,
  );
  router.get(
    "/:groupId/registry/connectorClasses",
    auth.can("view group"),
    registry.getActiveConnectorClasses,
  );
  router.get(
    "/:groupId/registry/aiModels",
    auth.can("view group"),
    registry.getActiveAiModels,
  );
  router.post("/:groupId", auth.can("edit group"), agents.createAgent);
  router.post(
    "/:groupId/:agentId/outputConnectors",
    auth.can("edit group"),
    connectors.createOutputConnector,
  );
  router.post(
    "/:groupId/:agentId/inputConnectors",
    auth.can("edit group"),
    connectors.createInputConnector,
  );
  router.put(
    "/:groupId/:nodeId/:nodeType/configuration",
    auth.can("edit group"),
    agents.updateNodeConfiguration,
  );
  router.get(
    "/:groupId/:id/ai-models",
    auth.can("view group"),
    models.getAgentAiModels,
  );
  router.delete(
    "/:groupId/:agentId/ai-models/:modelId",
    auth.can("edit group"),
    models.removeAgentAiModel,
  );
  router.post(
    "/:groupId/:agentId/ai-models",
    auth.can("edit group"),
    models.addAgentAiModel,
  );
  router.put(
    "/:groupId/:agentId/memory",
    auth.can("edit group"),
    memory.replaceAgentMemory,
  );
  router.get(
    "/:groupId/:agentId/memory",
    auth.can("edit group"),
    memory.getAgentMemory,
  );
  router.post(
    "/:groupId/:agentId/inputConnectors/existing",
    auth.can("edit group"),
    connectors.addExistingConnector,
  );
  router.post(
    "/:groupId/:agentId/outputConnectors/existing",
    auth.can("edit group"),
    connectors.addExistingConnector,
  );

  router.delete(
    "/:groupId/:agentId",
    auth.can("edit group"),
    agents.deleteAgent,
  );
}
