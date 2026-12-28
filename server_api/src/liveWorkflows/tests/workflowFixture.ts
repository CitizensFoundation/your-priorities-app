import { WorkflowService } from "../workflowService.js";
import { ModelGateway } from "../modelGateway.js";
import type { ConnectorService } from "../connectors.js";
import type { VmBrokerRegistry } from "../services/vmBrokerRegistry.js";
import { HostDirectory, SecretBox } from "../secrets.js";
import { fixture, hostId } from "./memoryStore.js";
import { fixtureModelsJson } from "./modelFixture.js";

export async function workflowFixture(
  dispatch: (command: {
    messageType: string;
    data: Record<string, unknown>;
  }) => Promise<unknown> = async () => ({ ok: true }),
) {
  const { store, run } = await fixture();
  const broker = {
    dispatchCommand: dispatch,
    isConnected: () => true,
    supportsConfirmedCancellation: () => true,
    supportsSerializedPreparations: () => true,
  } as unknown as VmBrokerRegistry;
  const hosts = new HostDirectory(
    JSON.stringify([
      {
        id: hostId,
        name: "test",
        token: "x".repeat(32),
        rootPath: "/tmp/workflows",
      },
    ]),
  );
  const service = new WorkflowService(
    store,
    broker,
    hosts,
    new SecretBox(Buffer.alloc(32, 3).toString("base64")),
    new ModelGateway(store, fixtureModelsJson),
    { snapshotBindings: async () => [] } as unknown as ConnectorService,
  );
  return { store, run, service };
}
