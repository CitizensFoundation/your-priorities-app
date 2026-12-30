import test from "node:test";
import assert from "node:assert/strict";
import { Agent, Response } from "undici";
import { createClient } from "@redis/client";
import type { Request, Response as ExpressResponse } from "express";
import iconv from "iconv-lite";

import {
  UrlPreviewError,
  createPinnedLookup,
  fetchPublicHtml,
  getUrlPreview,
  isPublicAddress,
  parseAndValidateUrl,
  sanitizeUrlForLogging,
} from "../services/urlPreviewService.js";
import {
  DEFAULT_MAX_REQUESTS,
  DEFAULT_WINDOW_MS,
  createUrlPreviewRateLimitOptions,
  sendRateLimitResponse,
  urlPreviewRateLimitKey,
} from "../services/urlPreviewRateLimiter.js";

const PUBLIC_IPV4 = "93.184.216.34";

const publicResolver = async () => [{ address: PUBLIC_IPV4, family: 4 }];

const htmlResponse = (
  html = "<html><head><title>Example</title></head></html>",
) =>
  new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });

const createDispatcherRecorder = () => {
  type Factory = NonNullable<
    NonNullable<Parameters<typeof fetchPublicHtml>[1]>["dispatcherFactory"]
  >;
  const records: (Parameters<Factory>[0] & { dispatcher: Agent })[] = [];
  const factory: Factory = (options) => {
    const dispatcher = new Agent();
    records.push({ ...options, dispatcher });
    return dispatcher;
  };
  return { factory, records };
};

const assertRejectCode = async (
  promise: Promise<unknown>,
  code: UrlPreviewError["code"],
) => {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof UrlPreviewError);
    assert.equal(error.code, code);
    return true;
  });
};

test("URL validation permits only credential-free HTTP(S) on ports 80 and 443", () => {
  assert.equal(
    parseAndValidateUrl("https://example.com/path#fragment").toString(),
    "https://example.com/path",
  );
  assert.equal(parseAndValidateUrl("http://example.com:443/path").port, "443");

  for (const url of [
    "",
    "example.com",
    "ftp://example.com/file",
    "rtsp://example.com/media",
    "https://user:password@example.com/",
    "https://example.com:8443/",
  ]) {
    assert.throws(
      () => parseAndValidateUrl(url),
      (error) =>
        error instanceof UrlPreviewError &&
        error.code === "INVALID_PREVIEW_URL",
      url,
    );
  }
});

test("address classification accepts only global unicast IPv4 and IPv6", () => {
  for (const address of ["8.8.8.8", "1.1.1.1", "2001:4860:4860::8888"]) {
    assert.equal(isPublicAddress(address), true, address);
  }

  for (const address of [
    "0.0.0.0",
    "10.0.0.1",
    "100.100.100.200",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.168.0.1",
    "192.0.2.1",
    "224.0.0.1",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "64:ff9b::7f00:1",
    "2001::ff:ffff:fffe",
    "2002:7f00:1::",
    "fc00::1",
    "fe80::1",
  ]) {
    assert.equal(isPublicAddress(address), false, address);
  }
});

test("literal private and alternative numeric loopback URLs are blocked before fetch", async () => {
  let fetchCalls = 0;
  const fetchFn = async () => {
    fetchCalls += 1;
    return htmlResponse();
  };

  for (const url of [
    "http://127.0.0.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://2130706433/",
    "http://[::1]/",
  ]) {
    await assertRejectCode(
      fetchPublicHtml(url, { fetchFn }),
      "PREVIEW_URL_BLOCKED",
    );
  }
  assert.equal(fetchCalls, 0);
});

test("a hostname with any non-public DNS answer is blocked", async () => {
  let fetchCalls = 0;
  await assertRejectCode(
    fetchPublicHtml("https://mixed.example/", {
      resolver: async () => [
        { address: PUBLIC_IPV4, family: 4 },
        { address: "10.0.0.5", family: 4 },
      ],
      fetchFn: async () => {
        fetchCalls += 1;
        return htmlResponse();
      },
    }),
    "PREVIEW_URL_BLOCKED",
  );
  assert.equal(fetchCalls, 0);
});

test("the connection dispatcher receives only validated, pinned DNS answers", async () => {
  const dispatchers = createDispatcherRecorder();
  let resolverCalls = 0;

  const result = await fetchPublicHtml("https://public.example/page", {
    resolver: async () => {
      resolverCalls += 1;
      return [
        { address: PUBLIC_IPV4, family: 4 },
        { address: "2001:4860:4860::8888", family: 6 },
      ];
    },
    dispatcherFactory: dispatchers.factory,
    fetchFn: async (url, options) => {
      assert.ok(url instanceof URL);
      assert.ok(options);
      assert.equal(url.hostname, "public.example");
      assert.equal(options.redirect, "manual");
      assert.equal(options.dispatcher, dispatchers.records[0].dispatcher);
      return htmlResponse();
    },
  });

  assert.equal(result.responseBytes > 0, true);
  assert.equal(resolverCalls, 1);
  assert.deepEqual(dispatchers.records[0].addresses, [
    { address: PUBLIC_IPV4, family: 4 },
    { address: "2001:4860:4860::8888", family: 6 },
  ]);
  assert.equal(dispatchers.records[0].dispatcher.closed, true);
});

test("pinned lookup never performs or substitutes a second DNS resolution", async () => {
  const lookup = createPinnedLookup([{ address: PUBLIC_IPV4, family: 4 }]);

  const all = await new Promise((resolve, reject) => {
    lookup("attacker-controlled.example", { all: true }, (error, addresses) =>
      error ? reject(error) : resolve(addresses),
    );
  });
  assert.deepEqual(all, [{ address: PUBLIC_IPV4, family: 4 }]);

  const single = await new Promise((resolve, reject) => {
    lookup("attacker-controlled.example", {}, (error, address, family) =>
      error ? reject(error) : resolve({ address, family }),
    );
  });
  assert.deepEqual(single, { address: PUBLIC_IPV4, family: 4 });
});

test("public redirects are followed manually and revalidated per hop", async () => {
  const resolvedHosts: string[] = [];
  const fetchedUrls: string[] = [];
  const dispatchers = createDispatcherRecorder();

  const result = await fetchPublicHtml("https://start.example/first", {
    resolver: async (hostname) => {
      resolvedHosts.push(hostname);
      return [{ address: PUBLIC_IPV4, family: 4 }];
    },
    dispatcherFactory: dispatchers.factory,
    fetchFn: async (url) => {
      fetchedUrls.push(url.toString());
      assert.ok(url instanceof URL);
      if (url.hostname === "start.example") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://next.example/final" },
        });
      }
      return htmlResponse();
    },
  });

  assert.deepEqual(resolvedHosts, ["start.example", "next.example"]);
  assert.deepEqual(fetchedUrls, [
    "https://start.example/first",
    "https://next.example/final",
  ]);
  assert.equal(result.requestUrl, "https://start.example/first");
  assert.equal(result.finalUrl, "https://next.example/final");
  assert.equal(result.redirectCount, 1);
  assert.equal(
    dispatchers.records.every((record) => record.dispatcher.closed),
    true,
  );
});

test("a public URL redirecting to a private host is blocked before the second fetch", async () => {
  let fetchCalls = 0;
  await assertRejectCode(
    fetchPublicHtml("https://start.example/", {
      resolver: async (hostname) =>
        hostname === "start.example"
          ? [{ address: PUBLIC_IPV4, family: 4 }]
          : [{ address: "127.0.0.1", family: 4 }],
      dispatcherFactory: createDispatcherRecorder().factory,
      fetchFn: async () => {
        fetchCalls += 1;
        return new Response(null, {
          status: 302,
          headers: { location: "https://internal.example/admin" },
        });
      },
    }),
    "PREVIEW_URL_BLOCKED",
  );
  assert.equal(fetchCalls, 1);
});

test("redirect limits are enforced", async () => {
  let fetchCalls = 0;
  await assertRejectCode(
    fetchPublicHtml("https://loop.example/", {
      maxRedirects: 2,
      resolver: publicResolver,
      dispatcherFactory: createDispatcherRecorder().factory,
      fetchFn: async () => {
        fetchCalls += 1;
        return new Response(null, {
          status: 302,
          headers: { location: "/again" },
        });
      },
    }),
    "PREVIEW_REDIRECT_LIMIT",
  );
  assert.equal(fetchCalls, 3);
});

test("response content type, status, and byte limits are enforced", async () => {
  const baseOptions = {
    resolver: publicResolver,
    dispatcherFactory: createDispatcherRecorder().factory,
  };

  await assertRejectCode(
    fetchPublicHtml("https://public.example/json", {
      ...baseOptions,
      fetchFn: async () =>
        new Response("{}", {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    }),
    "UNSUPPORTED_PREVIEW_CONTENT_TYPE",
  );

  await assertRejectCode(
    fetchPublicHtml("https://public.example/missing", {
      ...baseOptions,
      fetchFn: async () =>
        new Response("missing", {
          status: 404,
          headers: { "content-type": "text/html" },
        }),
    }),
    "PREVIEW_FETCH_FAILED",
  );

  await assertRejectCode(
    fetchPublicHtml("https://public.example/large", {
      ...baseOptions,
      maxBytes: 4,
      fetchFn: async () =>
        new Response("12345", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    }),
    "PREVIEW_RESPONSE_TOO_LARGE",
  );
});

test("declared oversized bodies are cancelled before the dispatcher closes", async (ctx) => {
  const events: string[] = [];
  const response = new Response("12345", {
    headers: { "content-type": "text/html", "content-length": "5" },
  });
  assert.ok(response.body);
  ctx.mock.method(response.body, "cancel", async () => {
    events.push("cancel");
  });
  const dispatcher = new Agent();
  ctx.mock.method(dispatcher, "close", async () => {
    events.push("close");
  });
  ctx.mock.method(dispatcher, "destroy", () => {
    events.push("destroy");
  });

  await assertRejectCode(
    fetchPublicHtml("https://public.example/large", {
      maxBytes: 4,
      resolver: publicResolver,
      dispatcherFactory: () => dispatcher,
      fetchFn: async () => response,
    }),
    "PREVIEW_RESPONSE_TOO_LARGE",
  );

  assert.deepEqual(events, ["cancel", "close"]);
});

test("the total request timeout maps to a typed gateway timeout", async () => {
  await assertRejectCode(
    fetchPublicHtml("https://slow.example/", {
      timeoutMs: 5,
      resolver: publicResolver,
      dispatcherFactory: createDispatcherRecorder().factory,
      fetchFn: async (_url, options) =>
        new Promise((_resolve, reject) => {
          const signal = options?.signal;
          assert.ok(signal);
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
    }),
    "PREVIEW_FETCH_TIMEOUT",
  );
});

test("wrapped Undici connection timeouts map to a typed gateway timeout", async () => {
  const cause: NodeJS.ErrnoException = new Error("Connect Timeout Error");
  cause.code = "UND_ERR_CONNECT_TIMEOUT";
  const wrappedError = new TypeError("fetch failed");
  wrappedError.cause = cause;

  await assertRejectCode(
    fetchPublicHtml("https://slow.example/", {
      resolver: publicResolver,
      dispatcherFactory: createDispatcherRecorder().factory,
      fetchFn: async () => {
        throw wrappedError;
      },
    }),
    "PREVIEW_FETCH_TIMEOUT",
  );
});

test("HTML decoding honors meta and XML character encoding declarations", async () => {
  const expectedTitle = "Hæ – Café";
  const declarations = [
    '<html><head><meta charset="windows-1252">',
    '<?xml version="1.0" encoding="windows-1252"?><html><head>',
  ];

  for (const [index, declaration] of declarations.entries()) {
    const encodedHtml = iconv.encode(
      `${declaration}<title>${expectedTitle}</title></head></html>`,
      "windows-1252",
    );
    const result = await fetchPublicHtml(
      `https://public.example/legacy-${index}`,
      {
        resolver: publicResolver,
        dispatcherFactory: createDispatcherRecorder().factory,
        fetchFn: async () =>
          new Response(encodedHtml, {
            headers: { "content-type": "text/html" },
          }),
      },
    );

    assert.match(result.html, new RegExp(expectedTitle));
  }
});

test("HTTP character encoding takes precedence over HTML metadata", async () => {
  const expectedTitle = "Hæ – Café";
  const encodedHtml = iconv.encode(
    `<html><head><meta charset="utf-8"><title>${expectedTitle}</title></head></html>`,
    "windows-1252",
  );
  const result = await fetchPublicHtml(
    "https://public.example/header-charset",
    {
      resolver: publicResolver,
      dispatcherFactory: createDispatcherRecorder().factory,
      fetchFn: async () =>
        new Response(encodedHtml, {
          headers: { "content-type": "text/html; charset=windows-1252" },
        }),
    },
  );

  assert.match(result.html, new RegExp(expectedTitle));
});

test("Open Graph parsing receives HTML only and preserves the success metadata", async () => {
  let scraperOptions!: { html?: string };
  const preview = await getUrlPreview(
    "https://public.example/article#section",
    {
      resolver: publicResolver,
      dispatcherFactory: createDispatcherRecorder().factory,
      fetchFn: async () =>
        htmlResponse(
          "<html><head><title>Secret-free title</title></head><body>raw body</body></html>",
        ),
      scraper: async (options) => {
        assert.ok(options?.html);
        scraperOptions = options;
        return {
          error: false,
          response: {},
          html: options.html,
          result: { ogTitle: "Secret-free title" },
        };
      },
    },
  );

  assert.deepEqual(Object.keys(scraperOptions), ["html"]);
  assert.match(scraperOptions.html ?? "", /raw body/);
  assert.equal(preview.result.ogTitle, "Secret-free title");
  assert.equal(preview.result.requestUrl, "https://public.example/article");
  assert.equal("html" in preview.result, false);
});

test("log sanitization drops paths, queries, fragments, and malformed input", () => {
  assert.equal(
    sanitizeUrlForLogging("https://example.com/path?secret=value#fragment"),
    "https://example.com",
  );
  assert.equal(sanitizeUrlForLogging("not a url"), "[invalid-url]");
});

test("URL preview rate limiting is Redis-backed and keyed by authenticated user", (ctx) => {
  const redisClient = createClient();
  ctx.mock.method(redisClient, "sendCommand", async () => 1);
  const options = createUrlPreviewRateLimitOptions(redisClient, {
    URL_PREVIEW_RATE_LIMIT_WINDOW_MS: "60000",
    URL_PREVIEW_RATE_LIMIT_MAX: "12",
  });

  assert.equal(options.windowMs, 60_000);
  assert.equal(options.max, 12);
  assert.equal(options.passOnStoreError, true);
  assert.equal(
    options.keyGenerator({ user: { id: 42 } } as Request),
    "user:42",
  );
  assert.match(
    options.keyGenerator({ ip: "2001:db8::1", socket: {} } as Request),
    /^ip:/,
  );
  assert.ok(options.store);
});

test("URL preview rate limiting uses safe defaults and a typed 429 response", (ctx) => {
  const redisClient = createClient();
  ctx.mock.method(redisClient, "sendCommand", async () => 1);
  const options = createUrlPreviewRateLimitOptions(redisClient, {
    URL_PREVIEW_RATE_LIMIT_WINDOW_MS: "invalid",
    URL_PREVIEW_RATE_LIMIT_MAX: "-1",
  });
  assert.equal(options.windowMs, DEFAULT_WINDOW_MS);
  assert.equal(options.max, DEFAULT_MAX_REQUESTS);
  assert.equal(
    urlPreviewRateLimitKey({ user: { id: 7 } } as Request),
    "user:7",
  );

  let status: number | undefined;
  let body: unknown;
  const response = {
    status(value: number) {
      status = value;
      return this;
    },
    send(value: unknown) {
      body = value;
      return this;
    },
  };
  sendRateLimitResponse({} as Request, response as ExpressResponse);
  assert.equal(status, 429);
  assert.deepEqual(body, {
    error: {
      code: "PREVIEW_RATE_LIMITED",
      message: "Too many URL preview requests.",
    },
  });
});
