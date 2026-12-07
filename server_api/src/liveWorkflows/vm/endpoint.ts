import { isLoopback } from "../contracts/loopback.js";
import { Agent as HttpAgent } from "node:http";
import { Agent, fetch as directFetch } from "undici";

const directHttp = new Agent();
const directWebSocket = new HttpAgent();

export interface WorkerRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  redirect?: "error";
  signal?: AbortSignal;
}

export function fetchWorkerEndpoint(value: string, init?: WorkerRequestOptions) {
  const url = workerEndpoint(value, "https:");
  // Pair fetch with its own dispatcher's Undici version, independent of Node's embedded copy.
  return url.protocol === "http:"
    ? directFetch(url, { ...init, redirect: "error", dispatcher: directHttp })
    : fetch(url, { ...init, redirect: "error" });
}

export function workerWebSocketOptions(url: URL) {
  return url.protocol === "ws:" ? { agent: directWebSocket } : {};
}

export function workerEndpoint(value: string, secureProtocol: "https:" | "wss:"): URL {
  const plainProtocol = secureProtocol === "https:" ? "http:" : "ws:";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid workflow endpoint URL");
  }
  if (url.username || url.password || url.hash ||
      (url.protocol !== secureProtocol && !(url.protocol === plainProtocol && isLoopback(url.hostname)))) {
    throw new Error(`Remote workflow endpoints require ${secureProtocol}// without embedded credentials`);
  }
  if (url.protocol === secureProtocol && process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
    throw new Error("Workflow TLS requires certificate verification");
  }
  return url;
}
