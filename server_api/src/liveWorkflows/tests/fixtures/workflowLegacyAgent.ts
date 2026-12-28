import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mock } from "node:test";
import {
  workflowGatewayTimeoutMs,
  workflowProviderTimeoutMs,
} from "../../runner/modelLimits.js";

// Use the actual older transport already installed by the API's Discord client.
const require = createRequire(import.meta.url);
const fromDiscord = createRequire(require.resolve("discord.js"));
assert.match(fromDiscord("undici/package.json").version, /^6\./);
const legacy: typeof import("undici") = fromDiscord("undici");
const configured = new legacy.Agent({ connections: 1 });
legacy.setGlobalDispatcher(configured);
const dispatch = mock.method(configured, "dispatch");
const server = createServer((_req, res) => res.end("local"));
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/`;
  assert.equal(await (await fetch(url)).text(), "local");
  await import("../../modelGateway.js");
  const { workflowDispatcher } = await import("../../workflowDispatcher.js");
  assert.equal(legacy.getGlobalDispatcher(), configured);
  assert.equal(await (await fetch(url)).text(), "local");
  for (const timeout of [workflowProviderTimeoutMs, workflowGatewayTimeoutMs]) {
    const response = await fetch(url, { dispatcher: workflowDispatcher(timeout) });
    assert.equal(await response.text(), "local");
    const options = dispatch.mock.calls.at(-1)!.arguments[0];
    assert.equal(options.headersTimeout, timeout);
    assert.equal(options.bodyTimeout, timeout);
  }
  assert.equal(dispatch.mock.callCount(), 4);
} finally {
  await configured.close();
  server.close();
}
