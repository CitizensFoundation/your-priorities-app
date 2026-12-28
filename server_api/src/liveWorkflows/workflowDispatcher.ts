import { createRequire } from "node:module";
import type { Dispatcher } from "undici";

// Node 24 fetch and Undici 6/7 share the v1 dispatcher. Loading Undici 8
// initializes its separate v2 dispatcher and also overwrites v1. Preserve the
// exact Node transport (including its NO_PROXY rules) across that synchronous load.
const nodeDispatcher = Symbol.for("undici.globalDispatcher.1");
const host = globalThis as typeof globalThis & { [nodeDispatcher]?: Dispatcher };
const existing = host[nodeDispatcher];
const undici: typeof import("undici") = createRequire(import.meta.url)("undici");
if (existing && host[nodeDispatcher] !== existing) host[nodeDispatcher] = existing;

/** Reuse the configured connection pool and extend timeouts only for this request. */
export function workflowDispatcher(timeoutMs: number): Dispatcher {
  // setGlobalDispatcher accepts transports that implement only dispatch().
  // Use this with Node fetch, which supplies v1 callbacks even for older agents.
  const active = host[nodeDispatcher] ?? undici.getGlobalDispatcher();
  const scoped = new undici.Dispatcher();
  scoped.dispatch = (options, handler) =>
    active.dispatch(
      { ...options, headersTimeout: timeoutMs, bodyTimeout: timeoutMs },
      handler,
    );
  return scoped;
}
