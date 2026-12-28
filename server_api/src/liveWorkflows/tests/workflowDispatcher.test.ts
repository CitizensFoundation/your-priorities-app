import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import undici from "undici";
import { workflowDispatcher } from "../workflowDispatcher.js";
import {
  workflowGatewayTimeoutMs,
  workflowProviderTimeoutMs,
} from "../runner/modelLimits.js";

function installNodeTransport(t: TestContext, active: Pick<undici.Dispatcher, "dispatch">) {
  const key = Symbol.for("undici.globalDispatcher.1");
  const previous = Reflect.get(globalThis, key);
  t.after(() => { Reflect.set(globalThis, key, previous); });
  assert.ok(Reflect.set(globalThis, key, active));
}

test("workflow timeouts follow the active dispatcher without changing its defaults", (t) => {
  const active = new undici.Agent();
  installNodeTransport(t, active);
  const calls: undici.Dispatcher.DispatchOptions[] = [];
  t.mock.method(
    active,
    "dispatch",
    (options: undici.Dispatcher.DispatchOptions) => {
      calls.push(options);
      return true;
    },
  );
  const request = {
    origin: "https://example.test",
    path: "/",
    method: "GET",
  } as const;
  for (const timeout of [workflowProviderTimeoutMs, workflowGatewayTimeoutMs]) {
    workflowDispatcher(timeout).dispatch(request, {});
    assert.deepEqual(calls.pop(), {
      ...request,
      headersTimeout: timeout,
      bodyTimeout: timeout,
    });
  }
  active.dispatch(request, {});
  assert.deepEqual(calls.pop(), request);
});

test("workflow timeouts support a dispatch-only transport and preserve its receiver and return value", (t) => {
  const calls: undici.Dispatcher.DispatchOptions[] = [];
  const handler = {};
  const active = {
    dispatch(options, received) {
      assert.equal(this, active);
      assert.equal(received, handler);
      calls.push(options);
      return false;
    },
  } satisfies Pick<undici.Dispatcher, "dispatch">;
  installNodeTransport(t, active);
  const request = { origin: "https://example.test", path: "/", method: "GET" } as const;
  for (const timeout of [workflowProviderTimeoutMs, workflowGatewayTimeoutMs]) {
    assert.equal(workflowDispatcher(timeout).dispatch(request, handler), false);
    assert.deepEqual(calls.pop(), {
      ...request, headersTimeout: timeout, bodyTimeout: timeout,
    });
  }
});

test("loading the gateway with environment proxies preserves an explicitly configured Agent", async () => {
  await promisify(execFile)(
    process.execPath,
    [
      "--import",
      "tsx",
      fileURLToPath(new URL("./fixtures/workflowCustomAgent.ts", import.meta.url)),
    ],
    {
      env: {
        PATH: process.env.PATH,
        NODE_USE_ENV_PROXY: "1",
        HTTPS_PROXY: "http://127.0.0.1:1",
      },
      timeout: 15_000,
    },
  );
});

test("loading the gateway preserves an Agent installed by Undici 6 for global and workflow fetch", async () => {
  await promisify(execFile)(
    process.execPath,
    ["--import", "tsx", fileURLToPath(new URL("./fixtures/workflowLegacyAgent.ts", import.meta.url))],
    { env: { PATH: process.env.PATH }, timeout: 15_000 },
  );
});

test("loading the gateway preserves environment proxies and NO_PROXY for global and workflow fetch", async (t) => {
  const connections: string[] = [];
  const server = createServer((req, res) => res.end(req.url));
  server.on("connect", (req, socket) => {
    connections.push(req.url!);
    // Observe CONNECT without forwarding the request anywhere.
    socket.end("HTTP/1.1 502 Test proxy\r\nContent-Length: 0\r\n\r\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const proxy = `http://127.0.0.1:${address.port}`;
  // Node resolves environment variables, NODE_OPTIONS and CLI flags at startup.
  for (const { flags, env, proxied, name } of [
    { flags: [], env: { NODE_USE_ENV_PROXY: "1" }, proxied: true },
    { flags: ["--no-use-env-proxy"], env: { NODE_USE_ENV_PROXY: "1" }, proxied: false },
    { flags: ["--use_env_proxy"], env: {}, proxied: true },
    { flags: ["--no_use_env_proxy"], env: { NODE_OPTIONS: "--use-env-proxy" }, proxied: false },
    {
      name: "a bare NO_PROXY entry does not bypass its subdomains on Node 24",
      flags: [],
      env: {
        NODE_USE_ENV_PROXY: "1",
        NO_PROXY: "example.test,127.0.0.1",
        TEST_PROXY_HOST: "sub.example.test",
      },
      proxied: true,
    },
    {
      name: "empty http_proxy overrides HTTP_PROXY",
      flags: [],
      env: { NODE_USE_ENV_PROXY: "1", http_proxy: "", NO_PROXY: "" },
      proxied: true,
    },
    {
      name: "empty https_proxy overrides HTTPS_PROXY",
      flags: [],
      env: { NODE_USE_ENV_PROXY: "1", https_proxy: "", HTTP_PROXY: "" },
      proxied: false,
    },
    {
      name: "empty no_proxy overrides NO_PROXY",
      flags: [],
      env: { NODE_USE_ENV_PROXY: "1", no_proxy: "", NO_PROXY: "localhost", HTTP_PROXY: "" },
      proxied: true,
    },
  ]) {
    await t.test(name ?? flags[0] ?? "NODE_USE_ENV_PROXY=1", async () => {
      connections.length = 0;
      await promisify(execFile)(
        process.execPath,
        [
          ...flags,
          "--import",
          "tsx",
          fileURLToPath(new URL("./fixtures/workflowProxy.ts", import.meta.url)),
        ],
        {
          env: {
            PATH: process.env.PATH,
            HTTP_PROXY: proxy,
            HTTPS_PROXY: proxy,
            NO_PROXY: "127.0.0.1",
            ...env,
          },
          timeout: 15_000,
        },
      );
      const host = env.TEST_PROXY_HOST ?? "localhost";
      assert.deepEqual(connections, Array(proxied ? 4 : 0).fill(`${host}:${address.port}`));
    });
  }
});
