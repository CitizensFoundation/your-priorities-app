import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { PassThrough } from "node:stream";

import type { AxiosRequestConfig, AxiosResponse } from "axios";
import {
  createRequestClient,
  type RequestOptions,
  type RequestResponse,
  type RequestMethod,
} from "../utils/requestCompat.js";

// The fixtures stand in only for axios(config), not its interceptors or defaults.
type FixtureResponse = Pick<
  AxiosResponse<unknown>,
  "status" | "statusText" | "headers" | "data"
>;
const requestWith = (
  transport: (config: AxiosRequestConfig) => Promise<FixtureResponse>,
) =>
  createRequestClient(
    {},
    transport as Parameters<typeof createRequestClient>[1],
  );

const runCallbackRequest = (
  requestFn: RequestMethod<unknown>,
  options: string | RequestOptions,
) => {
  return new Promise<{
    error: NodeJS.ErrnoException | null;
    response: RequestResponse<unknown> | null;
    body?: unknown;
  }>((resolve) => {
    requestFn(options, (error, response, body) => {
      resolve({ error, response, body });
    });
  });
};

test("request.get maps query params and returns text bodies", async () => {
  let seenConfig!: AxiosRequestConfig;

  const mockAxios = async (config: AxiosRequestConfig) => {
    seenConfig = config;
    return {
      status: 200,
      statusText: "OK",
      headers: { "x-test": "1" },
      data: "hello world",
    };
  };

  const request = requestWith(mockAxios);

  const result = await runCallbackRequest(request.get, {
    url: "https://example.com/items",
    qs: { page: "2", sort: "asc" },
    headers: { Authorization: "Bearer token" },
  });

  assert.equal(result.error, null);
  assert.ok(result.response);
  assert.equal(result.response.statusCode, 200);
  assert.equal(result.response.headers["x-test"], "1");
  assert.equal(result.body, "hello world");
  assert.equal(seenConfig.method, "get");
  assert.deepEqual(seenConfig.params, { page: "2", sort: "asc" });
  assert.equal(seenConfig.headers?.Authorization, "Bearer token");
  assert.equal(seenConfig.responseType, "text");
});

test("request.post sends json payloads and preserves parsed response objects", async () => {
  let seenConfig!: AxiosRequestConfig;

  const mockAxios = async (config: AxiosRequestConfig) => {
    seenConfig = config;
    return {
      status: 202,
      statusText: "Accepted",
      headers: { "content-type": "application/json" },
      data: { ok: true, id: 123 },
    };
  };

  const request = requestWith(mockAxios);

  const result = await runCallbackRequest(request.post, {
    url: "https://example.com/events",
    json: { name: "test-event" },
  });

  assert.equal(result.error, null);
  assert.ok(result.response);
  assert.equal(result.response.statusCode, 202);
  assert.deepEqual(result.body, { ok: true, id: 123 });
  assert.equal(seenConfig.method, "post");
  assert.deepEqual(seenConfig.data, { name: "test-event" });
  assert.equal(seenConfig.headers?.["Content-Type"], "application/json");
});

test("request(options, callback) respects explicit method overrides", async () => {
  let seenConfig!: AxiosRequestConfig;

  const mockAxios = async (config: AxiosRequestConfig) => {
    seenConfig = config;
    return {
      status: 200,
      statusText: "OK",
      headers: {},
      data: "method-ok",
    };
  };

  const request = requestWith(mockAxios);

  const result = await runCallbackRequest(request, {
    url: "https://example.com/plausible",
    method: "PUT",
    formData: {
      site_id: "yrpri",
      goal_type: "event",
    },
  });

  assert.equal(result.error, null);
  assert.equal(result.body, "method-ok");
  assert.equal(seenConfig.method, "put");
  assert.equal(typeof seenConfig.data.getHeaders, "function");
});

test("request.defaults can force binary responses", async () => {
  let seenConfig!: AxiosRequestConfig;

  const mockAxios = async (config: AxiosRequestConfig) => {
    seenConfig = config;
    return {
      status: 200,
      statusText: "OK",
      headers: { "content-type": "application/octet-stream" },
      data: Buffer.from([1, 2, 3, 4]),
    };
  };

  const request = requestWith(mockAxios);

  const binaryRequest = request.defaults({ encoding: null });
  const result = await runCallbackRequest(binaryRequest.get, {
    url: "https://example.com/file.bin",
  });

  assert.equal(result.error, null);
  assert.equal(seenConfig.responseType, "arraybuffer");
  assert.ok(Buffer.isBuffer(result.body));
  assert.deepEqual([...result.body], [1, 2, 3, 4]);
});

test("request supports error-only callbacks used by fire-and-forget call sites", async () => {
  const mockAxios = async () => {
    return {
      status: 204,
      statusText: "No Content",
      headers: {},
      data: "",
    };
  };

  const request = requestWith(mockAxios);

  const error = await new Promise((resolve) => {
    request.post(
      {
        url: "https://example.com/track",
        json: { ok: true },
      },
      (requestError) => resolve(requestError),
    );
  });

  assert.equal(error, null);
});

test("request supports two-argument callbacks used by existing get callers", async () => {
  const mockAxios = async () => {
    return {
      status: 200,
      statusText: "OK",
      headers: {},
      data: "done",
    };
  };

  const request = requestWith(mockAxios);

  const result = await new Promise<{
    first: NodeJS.ErrnoException | null;
    second: RequestResponse<string> | null;
  }>((resolve) => {
    request.get({ url: "https://example.com/goal" }, (first, second) => {
      resolve({ first, second });
    });
  });

  assert.equal(result.first, null);
  assert.ok(result.second);
  assert.equal(result.second.statusCode, 200);
  assert.equal(result.second.body, "done");
});

test("request.put builds multipart form data payloads", async () => {
  let seenConfig!: AxiosRequestConfig;

  const mockAxios = async (config: AxiosRequestConfig) => {
    seenConfig = config;
    return {
      status: 200,
      statusText: "OK",
      headers: {},
      data: "uploaded",
    };
  };

  const request = requestWith(mockAxios);

  const result = await runCallbackRequest(request.put, {
    url: "https://example.com/upload",
    formData: {
      file: {
        value: Buffer.from("hello"),
        options: { filename: "hello.txt" },
      },
      tag: "demo",
    },
  });

  assert.equal(result.error, null);
  assert.ok(result.response);
  assert.equal(result.response.statusCode, 200);
  assert.equal(result.body, "uploaded");
  assert.equal(seenConfig.method, "put");
  assert.equal(typeof seenConfig.data.getHeaders, "function");
  assert.match(
    String(seenConfig.headers?.["content-type"]),
    /^multipart\/form-data; boundary=/,
  );
});

test("request(url).pipe(...) streams response bodies", async () => {
  let seenConfig!: AxiosRequestConfig;

  const mockAxios = async (config: AxiosRequestConfig) => {
    seenConfig = config;
    const source = new PassThrough();
    process.nextTick(() => source.end("stream-ok"));

    return {
      status: 200,
      statusText: "OK",
      headers: { "content-type": "text/plain" },
      data: source,
    };
  };

  const request = requestWith(mockAxios);

  const output = request("https://example.com/report.txt");
  const chunks: Buffer[] = [];

  output.on("data", (chunk) => {
    chunks.push(chunk);
  });

  const [response] = await once(output, "response");
  await once(output, "end");

  assert.equal(seenConfig.method, "get");
  assert.equal(seenConfig.responseType, "stream");
  assert.equal(response.statusCode, 200);
  assert.equal(Buffer.concat(chunks).toString("utf8"), "stream-ok");
});

test("request surfaces axios errors to callbacks", async () => {
  const transportError = new Error("boom");

  const mockAxios = async () => {
    throw transportError;
  };

  const request = requestWith(mockAxios);

  const result = await runCallbackRequest(request.head, {
    url: "https://example.com/head",
  });

  assert.equal(result.error, transportError);
  assert.equal(result.response, null);
  assert.equal(result.body, undefined);
});

test("request.head supports string urls and returns response metadata", async () => {
  let seenConfig!: AxiosRequestConfig;

  const mockAxios = async (config: AxiosRequestConfig) => {
    seenConfig = config;
    return {
      status: 204,
      statusText: "No Content",
      headers: { etag: "abc123" },
      data: "",
    };
  };

  const request = requestWith(mockAxios);

  const result = await runCallbackRequest(
    request.head,
    "https://example.com/head",
  );

  assert.equal(result.error, null);
  assert.equal(seenConfig.method, "head");
  assert.ok(result.response);
  assert.equal(result.response.statusCode, 204);
  assert.equal(result.response.headers.etag, "abc123");
});

test("request surfaces request-style errno on transport errors", async () => {
  const transportError: NodeJS.ErrnoException = new Error("dns fail");
  transportError.code = "ENOTFOUND";

  const mockAxios = async () => {
    throw transportError;
  };

  const request = requestWith(mockAxios);

  const result = await runCallbackRequest(request.get, {
    url: "https://example.com/unreachable",
  });

  assert.equal(result.error, transportError);
  assert.equal(result.error.errno, "ENOTFOUND");
  assert.equal(result.response, null);
  assert.equal(result.body, undefined);
});
