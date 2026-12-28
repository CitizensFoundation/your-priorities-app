import assert from "node:assert/strict";
import dns from "node:dns";
import { mock } from "node:test";
import {
  workflowGatewayTimeoutMs,
  workflowProviderTimeoutMs,
} from "../../runner/modelLimits.js";

const { port } = new URL(process.env.HTTPS_PROXY!);
const host = process.env.TEST_PROXY_HOST ?? "localhost";
if (host !== "localhost") {
  // Even a broken bypass rule must not send the test hostname to DNS.
  mock.method(dns, "lookup", (
    name: string,
    options: dns.LookupOptions,
    done: (error: null, addresses: string | dns.LookupAddress[], family?: number) => void,
  ) => {
    assert.equal(name, host);
    if (options.all) done(null, [{ address: "127.0.0.1", family: 4 }]);
    else done(null, "127.0.0.1", 4);
  });
}
async function ordinaryFetch() {
  await assert.rejects(
    fetch(`https://${host}:${port}/ordinary`, {
      signal: AbortSignal.timeout(3000),
    }),
  );
  const direct = await fetch(`http://127.0.0.1:${port}/ordinary-bypass`, {
    signal: AbortSignal.timeout(3000),
  });
  assert.equal(await direct.text(), "/ordinary-bypass");
}

// Exercise Node's own dispatcher before and after the production import chain.
await ordinaryFetch();
await import("../../modelGateway.js");
await ordinaryFetch();
const { workflowDispatcher } = await import("../../workflowDispatcher.js");
for (const timeout of [workflowProviderTimeoutMs, workflowGatewayTimeoutMs]) {
  const dispatcher = workflowDispatcher(timeout);
  await assert.rejects(
    fetch(`https://${host}:${port}/proxied`, {
      dispatcher,
      signal: AbortSignal.timeout(3000),
    }),
  );
  const direct = await fetch(`http://127.0.0.1:${port}/bypass`, {
    dispatcher,
    signal: AbortSignal.timeout(3000),
  });
  assert.equal(await direct.text(), "/bypass");
}
