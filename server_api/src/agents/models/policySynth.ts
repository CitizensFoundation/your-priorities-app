import {
  sequelize,
  PsAgentClass,
  PsExternalApiUsage,
  PsModelUsage,
  PsAgentConnector,
  PsAgent,
  PsAgentAuditLog,
  PsAgentConnectorClass,
  PsAgentRegistry,
  PsAiModel,
  PsExternalApi,
} from "@policysynth/agents/dbModels/index.js";

// The package attaches these optional hooks at runtime. Its full initializer
// also performs schema synchronization, which callers here manage separately.
export async function associatePolicySynthModels() {
  for (const model of [
    PsAgentClass,
    PsExternalApiUsage,
    PsModelUsage,
    PsAgentConnector,
    PsAgent,
    PsAgentAuditLog,
    PsAgentConnectorClass,
    PsAgentRegistry,
    PsAiModel,
    PsExternalApi,
  ]) {
    if ("associate" in model && typeof model.associate === "function")
      await model.associate(sequelize.models);
  }
}
