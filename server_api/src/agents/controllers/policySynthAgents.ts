import type { Editable } from "../../models/queries.js";
import express from "express";
import type WebSocket from "ws";
import { AgentQueueManager } from "@policysynth/agents/operations/agentQueueManager.js";
import { AgentCostManager } from "@policysynth/agents/operations/agentCostsManager.js";
import { AgentManager } from "@policysynth/agents/operations/agentManager.js";
import { AgentConnectorManager } from "@policysynth/agents/operations/agentConnectorManager.js";
import { AgentRegistryManager } from "@policysynth/agents/operations/agentRegistryManager.js";
import { NewAiModelSetup } from "../managers/newAiModelSetup.js";
import { AgentMemoryController } from "./policySynth/AgentMemoryController.js";
import { AgentConnectorController } from "./policySynth/AgentConnectorController.js";
import { AgentModelController } from "./policySynth/AgentModelController.js";
import { AgentRegistryController } from "./policySynth/AgentRegistryController.js";
import { AgentController } from "./policySynth/AgentController.js";
import { AgentProcessingController } from "./policySynth/AgentProcessingController.js";
import { AgentCostController } from "./policySynth/AgentCostController.js";
import { registerAgentRoutes } from "./policySynth/routes.js";
import type { Group } from "../../models/instances.js";
export class PolicySynthAgentsController {
  readonly path = "/api/agents";
  readonly router = express.Router();
  constructor(readonly wsClients: Map<string, WebSocket>) {
    const queue = new AgentQueueManager();
    const costs = new AgentCostManager();
    const agents = new AgentManager();
    const connectors = new AgentConnectorManager();
    const registry = new AgentRegistryManager();
    registerAgentRoutes(this.router, {
      memory: new AgentMemoryController(agents),
      connectors: new AgentConnectorController(connectors),
      models: new AgentModelController(agents),
      registry: new AgentRegistryController(registry),
      agents: new AgentController(agents, connectors),
      processing: new AgentProcessingController(queue),
      costs: new AgentCostController(costs),
    });
    NewAiModelSetup.initializeModels();
    NewAiModelSetup.setupAiModels(1);
  }
  static async setupApiKeysForGroup(
    group: Editable<Group, "changed">,
  ): Promise<void> {
    return NewAiModelSetup.setupApiKeysForGroup(group);
  }
}
