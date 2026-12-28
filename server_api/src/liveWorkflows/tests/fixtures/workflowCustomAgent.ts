import assert from "node:assert/strict";
import { mock } from "node:test";
import undici from "undici";
import {
  workflowGatewayTimeoutMs,
  workflowProviderTimeoutMs,
} from "../../runner/modelLimits.js";

const configured = new undici.Agent({ connections: 1 });
undici.setGlobalDispatcher(configured);
await import("../../modelGateway.js");
const { workflowDispatcher } = await import("../../workflowDispatcher.js");
assert.equal(undici.getGlobalDispatcher(), configured, "the application owns this agent");

const dispatch = mock.method(configured, "dispatch", () => true);
for (const timeout of [workflowProviderTimeoutMs, workflowGatewayTimeoutMs]) {
  workflowDispatcher(timeout).dispatch(
    { origin: "https://example.test", path: "/", method: "GET" },
    {},
  );
}
assert.equal(dispatch.mock.callCount(), 2);
await configured.close();
