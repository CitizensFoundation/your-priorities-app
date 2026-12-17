import test from "node:test";
import assert from "node:assert/strict";
import {
  boundedFirecrawlJson,
  firecrawlBody,
  normalizeFirecrawl,
  publicDocumentUrl,
  requireObservedDocument,
  observedLinks,
  maximumFirecrawlResponseBytes,
} from "../firecrawl.js";

test("multi-megabyte search responses retain billing while normalized evidence stays bounded", async () => {
  const body = {
    success: true,
    creditsUsed: 5,
    data: {
      web: [
        { url: "https://example.gov/large", markdown: "text ".repeat(500_000) },
      ],
    },
  };
  const normalized = normalizeFirecrawl(
    await boundedFirecrawlJson(Response.json(body)),
    "search",
    { query: "fixture", limit: 1 },
  ) as any;
  assert.equal(normalized.creditsUsed, 5);
  assert.equal(normalized.pages[0].markdown.length, 60_000);
  assert.equal(normalized.pages[0].truncated, true);
  await assert.rejects(
    boundedFirecrawlJson(
      new Response("x".repeat(maximumFirecrawlResponseBytes + 1)),
    ),
    /byte limit/,
  );
});
import type { UsageReservation } from "../budget.js";
const binding: YpWorkflowConnector = {
  id: "web",
  label: "Web",
  kind: "firecrawl",
  resourceId: "web",
  writeEnabled: false,
  settings: { maxCreditsPerRequest: 12, creditMicros: 1000 },
};
const input = {
  url: "https://example.gov/statutes.pdf",
  sourceRequestId: "33333333-3333-4333-8333-333333333333",
  maxPages: 10,
  maxChars: 60000,
};
test("bounded document links confer only same-run, record, stage and binding retrieval capability", () => {
  const links = observedLinks(
    "[Specification](/jobs.pdf) [Private](http://127.0.0.1/secret) [Script](javascript:alert) [Fake](https://other.gov/missing)",
    "https://official.gov/jobs",
  );
  assert.equal(links.length, 2);
  assert.equal(links[0].url, "https://official.gov/jobs.pdf");
  const source = {
    runId: "run",
    nodeId: "education",
    recordId: "parent",
    status: "settled",
    description: "firecrawl:scrape",
    result: { binding: "web", links },
  } as unknown as UsageReservation;
  requireObservedDocument(
    source,
    "run",
    "education",
    "web",
    links[0].url,
    "parent",
  );
  for (const changed of ["record", "node", "run", "url"])
    assert.throws(() =>
      requireObservedDocument(
        source,
        changed === "run" ? "elsewhere" : "run",
        changed === "node" ? "licenses" : "education",
        "web",
        changed === "url" ? "https://official.gov/invented" : links[0].url,
        changed === "record" ? "other-parent" : "parent",
      ),
    );
  assert.equal(
    observedLinks(
      Array.from({ length: 100 }, (_, i) => `[page](/${i})`).join(" "),
      "https://official.gov/",
    ).length,
    50,
  );
});
test("document authority is scoped to a settled search in the same run, node and binding", () => {
  const source: UsageReservation = {
    id: input.sourceRequestId,
    runId: "run",
    nodeId: "research",
    status: "settled",
    fingerprint: "fixture",
    maximumMicros: 100,
    actualMicros: 10,
    createdAt: "2026-10-01",
    description: "firecrawl:search",
    result: { binding: "web", pages: [{ url: input.url + "#section" }] },
  };
  requireObservedDocument(source, "run", "research", "web", input.url);
  for (const changed of [
    { runId: "another" },
    { nodeId: "other" },
    { status: "unknown" as const },
    { result: { binding: "other", pages: [{ url: input.url }] } },
    {
      result: {
        binding: "web",
        pages: [{ url: "https://example.gov/different" }],
      },
    },
  ])
    assert.throws(
      () =>
        requireObservedDocument(
          { ...source, ...changed },
          "run",
          "research",
          "web",
          input.url,
        ),
      /completed search/,
    );
  assert.throws(() =>
    requireObservedDocument(undefined, "run", "research", "web", input.url),
  );
});
test("document requests reject unbounded, private and over-budget inputs", () => {
  const body = firecrawlBody(binding, "scrape", input);
  assert.deepEqual((body as any).parsers, [
    { type: "pdf", mode: "fast", maxPages: 10, pageMarkers: true },
  ]);
  assert.throws(
    () => firecrawlBody(binding, "scrape", { ...input, maxPages: 50 }),
    /credit bound/,
  );
  assert.throws(() =>
    firecrawlBody(binding, "scrape", { ...input, actions: [] }),
  );
  for (const url of [
    "http://127.0.0.1/x",
    "http://[::1]/x",
    "http://169.254.169.254/x",
    "http://a.internal/x",
    "file:///x",
    "https://user:pass@example.gov/x",
  ])
    assert.throws(() => publicDocumentUrl(url));
});
test("PDF coverage, provider warnings and text caps stay explicit; missing usage fails closed", () => {
  const reply = {
    success: true,
    creditsUsed: 11,
    data: {
      markdown: "a".repeat(1500),
      metadata: {
        contentType: "application/pdf",
        numPages: 10,
        totalPages: 30,
        statusCode: 200,
      },
    },
  };
  const limited = normalizeFirecrawl(reply, "scrape", {
    ...input,
    maxChars: 1000,
  }) as any;
  assert.equal(limited.markdown.length, 1000);
  assert.equal(limited.truncated, true);
  assert.deepEqual(limited.coverage.reasons, ["character-limit", "page-limit"]);
  reply.data.metadata.totalPages = 10;
  assert.equal(
    (normalizeFirecrawl(reply, "scrape", input) as any).truncated,
    false,
  );
  assert.equal(
    (
      normalizeFirecrawl(
        {
          ...reply,
          data: {
            ...reply.data,
            metadata: { contentType: "application/pdf", numPages: 10 },
          },
        },
        "scrape",
        input,
      ) as any
    ).truncated,
    true,
  );
  assert.throws(
    () =>
      normalizeFirecrawl({ ...reply, creditsUsed: undefined }, "scrape", input),
    /credit usage/,
  );
  assert.equal(
    (
      normalizeFirecrawl(
        { ...reply, data: { ...reply.data, warning: "partial" } },
        "scrape",
        input,
      ) as any
    ).truncated,
    true,
  );
});
test("the Firecrawl response reader stops when its byte limit is crossed", async () => {
  await assert.rejects(
    boundedFirecrawlJson(new Response("x".repeat(100)), 20),
    /byte limit/,
  );
  assert.deepEqual(
    await boundedFirecrawlJson(new Response('{"ok":true}'), 100),
    { ok: true },
  );
});

test("a run-authorized search replacement retains the original hold and can dispatch only once", async () => {
  const { fixture } = await import("./memoryStore.js");
  const { ConnectorService } = await import("../connectors.js");
  const { SecretBox } = await import("../secrets.js");
  for (const scenario of ["recovered", "second-502", "no-authorization"]) {
    const { store, run } = await fixture();
    const box = new SecretBox(Buffer.alloc(32, 3).toString("base64"));
    await store.transact(1, tx => tx.put("run-connector", run.id + ":web", {
      binding, secret: box.seal({ apiKey: "fixture" }, "connector:1:web"), createdBy: 10,
    }));
    let dispatches = 0;
    const service = new ConnectorService(store, box, async () => {
      if (++dispatches === 1 || scenario === "second-502") return new Response("", { status: 502 });
      return Response.json({ success: true, creditsUsed: 1, data: { web: [] } });
    }, false, undefined, scenario === "no-authorization" ? undefined : run.id);
    const request = {
      id: input.sourceRequestId, runId: run.id, nodeId: run.nodeIds[0], recordId: "job-1",
      binding: "web", operation: "search", input: { query: "job classification", limit: 1 },
    };
    if (scenario === "recovered") {
      const result = await service.request(1, request);
      assert.deepEqual(await service.request(1, request), result);
      await assert.rejects(service.request(1, { ...request, input: { query: "other", limit: 1 } }), /changed/);
    } else {
      await assert.rejects(service.request(1, request), /502/);
      await assert.rejects(service.request(1, request), /pending or unknown/);
    }
    assert.equal(dispatches, scenario === "no-authorization" ? 1 : 2);
    const receipts = await store.transact(1, tx => tx.list<UsageReservation>("usage"));
    const original = receipts.find(r => r.id === request.id)!;
    assert.equal(original.status, "unknown");
    assert.equal(original.maximumMicros, 12000);
    if (scenario === "no-authorization") {
      assert.equal(original.replacementRequestId, undefined);
    } else {
      const replacement = receipts.find(r => r.id === original.replacementRequestId)!;
      assert.equal(replacement.replacesRequestId, original.id);
      assert.equal(replacement.status, scenario === "recovered" ? "settled" : "unknown");
      const before = await store.transact(1, tx => tx.get<YpWorkflowRun>("run", run.id));
      assert.equal(before?.replacedSearchReservedMicros, 12000);
      assert.equal(before.reservedMicros, scenario === "recovered" ? 12000 : 24000);
      if (scenario === "recovered") {
        const restarted = new ConnectorService(store, box, async () => {
          dispatches++;
          throw new Error("Replay must not dispatch another search");
        });
        assert.deepEqual(await restarted.request(1, request), replacement.result);
        await assert.rejects(
          restarted.request(1, { ...request, input: { query: "changed", limit: 1 } }),
          /changed/,
        );
        await service.budget.settle(1, original.id, 2000, { creditsUsed: 2 }, true);
        const after = await store.transact(1, tx => tx.get<YpWorkflowRun>("run", run.id));
        assert.equal(after?.reservedMicros, 0);
        assert.equal(after.replacedSearchReservedMicros, 0);
        assert.equal(after.spentMicros, 3000);
        assert.deepEqual(await restarted.request(1, request), replacement.result);
        assert.equal(dispatches, 2);
      }
    }
  }
});

test("supplemental document timeouts retain earlier excerpts, one reservation and no duplicate request", async () => {
  const { fixture } = await import("./memoryStore.js");
  const { ConnectorService } = await import("../connectors.js");
  const { SecretBox } = await import("../secrets.js");
  for (const responseCase of [200, 408, 502, 504, 522, 524, 429, 500, "legacy"] as const) {
    const legacy = responseCase === "legacy";
    const status = legacy ? 502 : responseCase;
    const { store, run } = await fixture();
    const node = run.graph.nodes[0];
    node.configuration = {
      maxDocuments: 2,
      onSupplementalDocumentTimeout: "record_gap",
    };
    const box = new SecretBox(Buffer.alloc(32, 3).toString("base64"));
    await store.transact(1, async (tx) => {
      await tx.put("run", run.id, run);
      await tx.put("run-connector", run.id + ":web", {
        binding,
        secret: box.seal({ apiKey: "fixture" }, "connector:1:web"),
        createdBy: 10,
      });
    });
    let dispatches = 0;
    const service = new ConnectorService(store, box, async (address) => {
      dispatches++;
      return String(address).endsWith("/search")
        ? Response.json({
            success: true,
            creditsUsed: 1,
            data: { web: [{ url: input.url, markdown: "Prior excerpt." }] },
          })
        : status === 200
          ? Response.json({
              success: true,
              creditsUsed: 1,
              data: {
                markdown: "Gateway Timeout",
                metadata: { statusCode: 504 },
              },
            })
          : new Response("", { status });
    }, false, status === 502 ? run.id : undefined);
    const base = {
      runId: run.id,
      nodeId: node.id,
      recordId: "record-1",
      binding: "web",
    };
    await service.request(1, {
      ...base,
      id: input.sourceRequestId,
      operation: "search",
      input: { query: "criteria", limit: 1 },
    });
    const request = {
      ...base,
      id: "55555555-5555-4555-8555-555555555555",
      operation: "scrape",
      input,
    };
    if ([429, 500].includes(status)) {
      await assert.rejects(
        service.request(1, request),
        new RegExp(String(status)),
      );
      assert.equal(
        (await store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", run.id)))
          ?.status,
        "paused",
      );
      continue;
    }
    if (legacy)
      await store.transact(1, (tx) =>
        tx.put("source", run.sourceHash, {
          files: {
            "manifest.json": JSON.stringify({
              id: "skills-first",
              version: "1.4.1",
            }),
          },
        }),
      );
    const result = (await service.request(1, request)) as Record<string, any>;
    if (legacy) {
      assert.equal(
        result.coverage.evidenceGap,
        "supplemental_document_timeout",
      );
      assert.equal(
        result.coverage.recoveryReason,
        "supplemental_document_bad_gateway",
      );
    }
    assert.equal(
      result.evidenceGap,
      status === 502 && !legacy
        ? "supplemental_document_bad_gateway"
        : "supplemental_document_timeout",
    );
    if (status === 502) assert.equal(result.coverage.statusCode, 502);
    assert.equal(result.markdown, "Prior excerpt.");
    assert.equal(result.coverage.sourceRequestId, input.sourceRequestId);
    assert.deepEqual(await service.request(1, request), result);
    assert.equal(dispatches, 2);
    const held = await store.transact(1, (tx) =>
      tx.get<YpWorkflowRun>("run", run.id),
    );
    assert.equal(held?.status, "running");
    if (status === 200) {
      assert.equal(held?.reservedMicros, 0);
      assert.equal(held.spentMicros, 2000);
      continue;
    }
    assert.equal(held?.reservedMicros, 12000);
    await service.budget.settle(1, request.id, 1000, { creditsUsed: 1 }, true);
    assert.equal(
      (await store.transact(1, (tx) => tx.get<YpWorkflowRun>("run", run.id)))
        ?.followupTimeoutReservedMicros,
      0,
    );
  }
});
