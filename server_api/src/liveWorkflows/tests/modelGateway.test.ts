import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ModelGateway, validateProviderEnvironment } from "../modelGateway.js";
import { fixture, hostId, runId } from "./memoryStore.js";
import { workflowFixture } from "./workflowFixture.js";
import { fixtureModel as definition } from "./modelFixture.js";
import { builtinProcessingModels } from "../modelCatalog.js";
import { tokenCost } from "../schemas.js";
import type { UsageReservation } from "../budget.js";
import { planReuse } from "../reuse.js";
import { modelJson } from "../runner/modelJson.js";
import {
  openAiProcessingReply,
  generateOpenAiProcessing,
} from "../openAiProcessing.js";
import {
  workflowProviderTimeoutMs,
  workflowGatewayTimeoutMs,
  workflowSocketTimeoutMs,
} from "../runner/modelLimits.js";

test("reasoning effort reaches the bounded provider adapter from the immutable run without changing Codex", async (t) => {
  const { store } = await fixture();
  const model = {
    ...builtinProcessingModels("fast").find(
      (item) => item.id === "gpt-6-luna-priority",
    )!,
    keyEnv: "YP_TEST_REASONING_KEY",
  };
  // This test enters the real provider adapter but intercepts generation before network access.
  const envNames = [
    model.keyEnv,
    "AZURE_OPENAI_KEY",
    "PS_AGENT_OVERRIDE_OPENAI_API_KEY",
    "OPENAI_BASE_URL",
    "OPENAI_ENFORCE_EU_REGION",
  ];
  const before = envNames.map((name) => process.env[name]);
  envNames.forEach((name) => delete process.env[name]);
  process.env[model.keyEnv] = "fixture-only";
  t.after(() =>
    envNames.forEach((name, index) => {
      if (before[index] === undefined) delete process.env[name];
      else process.env[name] = before[index];
    }),
  );
  const efforts: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string | URL | Request, init?: RequestInit) => {
      assert.equal(String(url), "https://api.openai.com/v1/responses");
      const body = JSON.parse(String(init?.body));
      assert.equal(body.model, "gpt-6-luna");
      efforts.push(body.reasoning.effort);
      assert.equal(body.max_output_tokens, 65536);
      assert.equal(body.service_tier, "priority");
      assert.equal(body.store, false);
      assert.ok(init?.signal);
      assert.equal(typeof init?.dispatcher?.dispatch, "function");
      assert.ok(workflowGatewayTimeoutMs > workflowProviderTimeoutMs);
      assert.ok(workflowSocketTimeoutMs > workflowGatewayTimeoutMs);
      return Response.json({
        id: "resp_fixture",
        status: "completed",
        service_tier: "priority",
        usage: { input_tokens: 100, output_tokens: 500 },
        output: [
          {
            type: "message",
            phase: "commentary",
            content: [
              { type: "output_text", text: "Commentary must not become JSON" },
            ],
          },
          {
            type: "message",
            phase: "final_answer",
            content: [{ type: "output_text", text: "{}" }],
          },
        ],
      });
    },
  );
  const gateway = new ModelGateway(store, JSON.stringify([model]));
  await store.transact(1, async (tx) => {
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    run.graph.nodes[0].models.default = model.id;
    await tx.put("run", runId, run);
    await tx.put("run-models", runId, gateway.catalog());
    tx.state.config.codexReasoningEffort = "low";
    tx.state.graph.nodes[0].reasoningEffort = "medium";
  });
  const request = {
    id: randomUUID(),
    runId,
    nodeId: "analyze",
    system: "Inspect",
    input: "hello",
  };
  const response = (await gateway.call(1, request)) as {
    appliedServiceTier: string;
  };
  assert.equal(response.appliedServiceTier, "priority");
  await gateway.call(1, request);
  assert.deepEqual(efforts, ["max"]); // Live graph changes cannot alter this run or re-spend its request.
  await store.transact(1, async (tx) => {
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    run.graph.nodes[0].reasoningEffort = "high";
    await tx.put("run", runId, run);
  });
  await assert.rejects(gateway.call(1, request), /different|reused|match/i);
  await gateway.call(1, { ...request, id: randomUUID() });
  assert.deepEqual(efforts, ["max", "high"]);
  assert.equal(
    await store.transact(1, async (tx) => tx.state.config.codexReasoningEffort),
    "low",
  );
});

test("the actual OpenAI transport makes only one attempt on an ambiguous connection failure", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    throw new TypeError("connection reset");
  });
  await assert.rejects(
    generateOpenAiProcessing(definition, "fixture-only", "", "record"),
    /Connection error/,
  );
  assert.equal(calls, 1);
});
test("a priority reservation settles standard prices when the provider reports a downgrade", async () => {
  const { store } = await fixture();
  const model = builtinProcessingModels("fast").find(
    (item) => item.id === "gpt-6-luna-priority",
  )!;
  const gateway = new ModelGateway(
    store,
    JSON.stringify([model]),
    async (selected) => {
      assert.equal(selected.inferenceType, "priority");
      return {
        content: "{}",
        tokensIn: 1000,
        cachedInTokens: 200,
        cacheWriteInTokens: 100,
        tokensOut: 100,
        appliedServiceTier: "default",
      };
    },
  );
  await store.transact(1, async (tx) => {
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    run.graph.nodes[0].models.default = model.id;
    await tx.put("run", runId, run);
    await tx.put("run-models", runId, gateway.catalog());
  });
  const response = (await gateway.call(1, {
    id: randomUUID(),
    runId,
    nodeId: "analyze",
    system: "Inspect",
    input: "example",
  })) as {
    costMicros: number;
    appliedServiceTier: string;
    requestedServiceTier: string;
  };
  assert.equal(response.requestedServiceTier, "priority");
  assert.equal(response.appliedServiceTier, "default");
  assert.equal(response.costMicros, 135);
});
test("global provider overrides cannot silently change an approved model's billing identity", () => {
  const env = { YP_TEST_MODEL_KEY: "fixture" };
  assert.doesNotThrow(() => validateProviderEnvironment(definition, env));
  for (const override of [
    {
      AZURE_OPENAI_KEY: "key",
      AZURE_ENDPOINT: "https://example.invalid",
      AZURE_DEPLOYMENT_NAME: "different-model",
    },
    { PS_AGENT_OVERRIDE_OPENAI_API_KEY: "another-key" },
    { OPENAI_BASE_URL: "https://example.invalid" },
    { OPENAI_ENFORCE_EU_REGION: "true" },
  ])
    assert.throws(
      () => validateProviderEnvironment(definition, { ...env, ...override }),
      /conflict with workflow pricing/,
    );
  assert.throws(
    () => validateProviderEnvironment(definition, {}),
    /credential is not configured/,
  );
});
test("paid model calls record cached-input prices and reuse settled results without another provider call", async () => {
  const { store } = await fixture();
  let calls = 0;
  const gateway = new ModelGateway(
    store,
    JSON.stringify([definition]),
    async () => {
      calls++;
      return {
        content: '{"ok":true}',
        tokensIn: 1000,
        cachedInTokens: 200,
        tokensOut: 100,
      };
    },
  );
  await store.transact(1, (tx) =>
    tx.put("run-models", runId, gateway.catalog()),
  );
  const request = {
    id: randomUUID(),
    runId,
    nodeId: "analyze",
    system: "Review this text",
    input: { text: "hello" },
  };
  const result = (await gateway.call(1, request)) as { costMicros: number };
  assert.equal(result.costMicros, 2500);
  assert.deepEqual(await gateway.call(1, request), result);
  assert.equal(calls, 1);
  assert.equal(
    await store.transact(1, async (tx) => tx.state.spentMicros),
    2500,
  );
});
for (const recovered of [true, false]) {
  test(`model replay after authorization and ${recovered ? "response" : "billing-only"} reconciliation`, async () => {
    const { store, service } = await workflowFixture();
    let calls = 0;
    const gateway = new ModelGateway(store, JSON.stringify([definition]), async () => {
      if (++calls === 1) throw new Error("no receipt");
      return { content: '{"replacement":true}', tokensIn: 10, tokensOut: 1 };
    });
    await store.transact(1, async (tx) => {
      tx.state.activeRunId = runId;
      await tx.put("run-models", runId, gateway.catalog());
    });
    const request = {
      id: randomUUID(), runId, nodeId: "analyze", recordId: "job-1",
      system: "review", input: {},
    };
    await assert.rejects(gateway.call(1, request), /no receipt/);
    const original = (await store.transact(1, (tx) =>
      tx.get<UsageReservation>("usage", request.id),
    ))!;
    const replacementId = await gateway.budget.authorizeModelReplacement(
      1, runId, request.id, original.fingerprint,
    );
    if (recovered) {
      const before = await store.events(1, 0);
      for (const malformed of [
        { content: { answer: true } },
        { content: "   " },
        { content: "{}", incompleteReason: false },
        { incompleteReason: "" },
        {},
        [],
        "null",
      ] as YpWorkflowJson[]) {
        await assert.rejects(
          gateway.budget.settle(1, request.id, 28, malformed, true),
          /model response.*content.*null/i,
        );
      }
      await store.transact(1, async (tx) => {
        const held = (await tx.get<UsageReservation>("usage", request.id))!;
        assert.equal(held.status, "unknown");
        assert.equal(held.replacementRequestId, replacementId);
        assert.equal(await tx.get("usage", replacementId), undefined);
        assert.equal(tx.state.spentMicros, 0);
        assert.equal(tx.state.reservedMicros, original.maximumMicros);
        assert.equal(
          (await tx.get<YpWorkflowRun>("run", runId))!.replacedModelReservedMicros,
          original.maximumMicros,
        );
      });
      assert.deepEqual(await store.events(1, 0), before);
    }
    const response = { content: '{"original":true}', tokensIn: 10, tokensOut: 1 };
    await gateway.budget.settle(1, request.id, 28, recovered ? response : null, true);
    await service.controlRun(1, { userId: 10, admin: false }, runId, "resume");
    await assert.rejects(
      gateway.call(1, { ...request, input: { changed: true } }),
      /does not match/,
    );
    const result = await gateway.call(1, request);
    assert.deepEqual(await gateway.call(1, request), result);
    assert.equal(calls, recovered ? 1 : 2);
    if (recovered) assert.deepEqual(result, response);
    await store.transact(1, async (tx) => {
      const run = (await tx.get<YpWorkflowRun>("run", runId))!;
      const replacement = await tx.get<UsageReservation>("usage", replacementId);
      assert.equal(replacement?.status, recovered ? undefined : "settled");
      assert.equal(run.nodeCosts!.analyze.requests, calls);
      assert.equal(run.replacedModelReservedMicros, 0);
      assert.equal(run.reservedMicros, 0);
      assert.equal(tx.state.reservedMicros, 0);
      assert.equal(tx.state.spentMicros, 28 + (replacement?.actualMicros ?? 0));
    });
    if (recovered) {
      // Simulate a malformed settlement persisted before validation was added.
      await store.transact(1, async (tx) => {
        const settled = (await tx.get<UsageReservation>("usage", request.id))!;
        settled.result = { content: { answer: true } };
        await tx.put("usage", request.id, settled);
      });
      await assert.rejects(gateway.call(1, request), /malformed.*blocked/i);
      assert.equal(calls, 1);
    }
  });
}

test("a billing-only replacement blocks replay even after the original response is recovered", async () => {
  const { store, service } = await workflowFixture();
  let calls = 0;
  const gateway = new ModelGateway(store, JSON.stringify([definition]), async () => {
    calls++;
    throw new Error("ambiguous outcome");
  });
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    await tx.put("run-models", runId, gateway.catalog());
  });
  const request = {
    id: randomUUID(), runId, nodeId: "analyze", system: "review", input: {},
  };
  const resume = () =>
    service.controlRun(1, { userId: 10, admin: false }, runId, "resume");
  await assert.rejects(gateway.call(1, request), /ambiguous outcome/);
  const original = (await store.transact(1, (tx) =>
    tx.get<UsageReservation>("usage", request.id),
  ))!;
  const replacementId = await gateway.budget.authorizeModelReplacement(
    1, runId, request.id, original.fingerprint,
  );
  await resume();
  await assert.rejects(gateway.call(1, request), /ambiguous outcome/);
  await gateway.budget.settle(1, replacementId, 28, null, true);
  await resume();
  const rejectsReplay = () =>
    assert.rejects(gateway.call(1, request), {
      code: "model_response_unavailable",
      message: /replacement.*response.*new run/i,
    });
  await rejectsReplay();
  await gateway.budget.settle(1, request.id, 100, { content: "{}" }, true);
  await rejectsReplay();
  assert.equal(calls, 2);
  await store.transact(1, async (tx) => {
    assert.equal(tx.state.spentMicros, 128);
    assert.equal(tx.state.reservedMicros, 0);
    assert.equal((await tx.list("usage")).length, 2);
  });
});

test("only an explicitly authorized identical model replay gets one separately metered replacement", async () => {
  const { store, run, service } = await workflowFixture();
  const cap = 5_000_000;
  const resume = (budget: number) =>
    service.controlRun(
      1,
      { userId: 10, admin: false },
      runId,
      "resume",
      budget,
    );
  // Both calls fit the $5 trial, but each hold exceeds $2.
  const model = { ...definition, outputMicrosPerMillion: 2_000_000_000 };
  const assetId = randomUUID();
  run.nodeFingerprints = { analyze: "approved-analysis" };
  run.inputCount = 1;
  run.sample = {
    recordIds: ["one"], populationCount: 1,
    populationLengthRange: [1, 1], sampleLengthRange: [1, 1],
  };
  let calls = 0;
  const gateway = new ModelGateway(store, JSON.stringify([model]), async () => {
    if (++calls === 1) throw new Error("no receipt");
    return { content: "{}", tokensIn: 10, tokensOut: 1 };
  });
  await store.transact(1, async (tx) => {
    tx.state.activeRunId = runId;
    tx.state.config.budgetMicros = tx.state.config.trialBudgetMicros = cap;
    await tx.put("asset", assetId, {
      id: assetId, checksum: "part",
      stagePart: { runId, nodeId: "analyze", part: 0, parts: 1 },
    });
    await tx.put("run", runId, { ...run, mode: "trial", budgetMicros: cap });
    await tx.put("run-models", runId, gateway.catalog());
  });
  const request = {
    id: randomUUID(),
    runId,
    nodeId: "analyze",
    system: "review",
    input: {},
  };
  await assert.rejects(gateway.call(1, request), /no receipt/);
  await assert.rejects(gateway.call(1, request), /reconcile/);
  const original = (await store.transact(1, (tx) =>
    tx.get<UsageReservation>("usage", request.id),
  ))!;
  const authorize = (hash: string) =>
    gateway.budget.authorizeModelReplacement(1, runId, request.id, hash);
  assert.ok(original.maximumMicros > 2_000_000);
  await assert.rejects(resume(cap), /Reconcile outstanding usage/);
  await assert.rejects(authorize("wrong"), /ineligible/);
  const replacement = await authorize(original.fingerprint);
  assert.equal(await authorize(original.fingerprint), replacement);
  await assert.rejects(resume(original.maximumMicros - 1), /must cover/);
  await assert.rejects(resume(cap + 1), /workspace allowance/);
  await store.transact(1, async (tx) => {
    tx.state.config.budgetMicros = cap + 1;
    const held = (await tx.get<YpWorkflowRun>("run", runId))!;
    assert.equal(held.replacedModelReservedMicros, original.maximumMicros);
    assert.equal(tx.state.trialReservedMicros, original.maximumMicros);
  });
  await assert.rejects(resume(cap + 1), /Trial allowance/);
  await resume(cap);
  const execution = { executionId: "model-replay" };
  assert.deepEqual(
    await service.runnerEvent(1, hostId, runId, "run.started", execution, "model-start"),
    { launch: true },
  );
  await assert.rejects(
    gateway.call(1, { ...request, system: "changed" }),
    /does not match/,
  );
  const result = await gateway.call(1, request);
  assert.deepEqual(await gateway.call(1, request), result);
  await store.transact(1, async (tx) => {
    const item = (await tx.get<UsageReservation>("usage", replacement))!;
    assert.equal(item.replacesRequestId, request.id);
    assert.equal(item.status, "settled");
    assert.equal(tx.state.spentMicros, item.actualMicros);
    assert.equal(tx.state.reservedMicros, original.maximumMicros);
    assert.equal(
      (await tx.get<UsageReservation>("usage", request.id))?.status,
      "unknown",
    );
  });
  await service.runnerEvent(1, hostId, runId, "node.progress", {
    ...execution,
    nodeId: "analyze", processed: 1, total: 1, complete: true,
    stageOutput: { checksum: "content", assetIds: [assetId] },
  }, "analysis-complete");
  await service.runnerEvent(
    1,
    hostId,
    runId,
    "run.completed",
    execution,
    "model-complete",
  );
  await gateway.budget.settle(1, request.id, 100, { content: '{"late":true}' }, true);
  await store.transact(1, async (tx) => {
    const completed = (await tx.get<YpWorkflowRun>("run", runId))!;
    assert.equal(completed.status, "completed");
    assert.equal(completed.replacedModelReservedMicros, 0);
    assert.equal(tx.state.reservedMicros, 0);
    assert.equal(tx.state.trialReservedMicros, 0);
    const fullCost = (result as { costMicros: number }).costMicros + 100;
    assert.equal(completed.stageOutputs!.analyze.spentMicros, fullCost);
    const rerun: YpWorkflowRun = { ...run, id: randomUUID(), mode: "trial" };
    rerun.graph.nodes.push({ ...rerun.graph.nodes[0], id: "research" });
    rerun.graph.edges.push({ id: "next", source: "analyze", target: "research" });
    rerun.nodeIds.push("research");
    await planReuse(tx, rerun, { runId, fromNodeId: "research" });
    assert.equal(rerun.reuse?.historicalMicros, fullCost);
    assert.equal(rerun.spentMicros, 0);
  });
  assert.deepEqual(await gateway.call(1, request), result);
  assert.equal(calls, 2);
});
test("changed prices, oversized input and missing model selection cannot reach a paid provider", async () => {
  const { store } = await fixture();
  let calls = 0;
  const gateway = new ModelGateway(
    store,
    JSON.stringify([definition]),
    async () => {
      calls++;
      throw new Error("must not call");
    },
  );
  const request = {
    id: randomUUID(),
    runId,
    nodeId: "analyze",
    system: "",
    input: { text: "hello" },
  };
  await store.transact(1, (tx) =>
    tx.put("run-models", runId, [
      { ...gateway.catalog()[0], priceVersion: "obsolete" },
    ]),
  );
  await assert.rejects(gateway.call(1, request), /pricing changed/);
  await store.transact(1, (tx) =>
    tx.put("run-models", runId, gateway.catalog()),
  );
  await assert.rejects(
    gateway.call(1, { ...request, input: "x".repeat(200_000) }),
    /context bound/,
  );
  assert.equal(calls, 0);
  assert.equal(
    await store.transact(1, async (tx) => tx.state.reservedMicros),
    0,
  );
});
test("Luna reservations cover cache writes and settle cached, written and ordinary tokens separately", async () => {
  const { store } = await fixture();
  const model = builtinProcessingModels().find(
    (entry) => entry.id === "gpt-6-luna",
  )!;
  let calls = 0;
  const gateway = new ModelGateway(store, JSON.stringify([model]), async () => {
    calls++;
    return {
      content: "{}",
      tokensIn: 1000,
      cachedInTokens: 200,
      cacheWriteInTokens: 300,
      tokensOut: 100,
    };
  });
  await store.transact(1, async (tx) => {
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    run.graph.nodes[0].models.default = model.id;
    await tx.put("run", runId, run);
    await tx.put("run-models", runId, gateway.catalog());
  });
  const request = {
    id: randomUUID(),
    runId,
    nodeId: "analyze",
    system: "",
    input: "hello",
  };
  const result = (await gateway.call(1, request)) as { costMicros: number };
  assert.equal(result.costMicros, 140); // $0.00005 ordinary + $0.000002 read + $0.000038 write + $0.00005 output.
  const inputBound = Buffer.byteLength(JSON.stringify(request.input)) + 1024;
  const reservation = (await store.transact(1, (tx) =>
    tx.get<UsageReservation>("usage", request.id),
  ))!;
  assert.equal(
    reservation.maximumMicros,
    tokenCost(inputBound, model.cacheWriteInputMicrosPerMillion!) +
      tokenCost(model.maxOutputTokens, model.outputMicrosPerMillion),
  );
  assert.equal(reservation.status, "settled");
  assert.deepEqual(await gateway.call(1, request), result);
  assert.equal(calls, 1);

  // A cap that would only cover ordinary input must stop before dispatch.
  await store.transact(1, async (tx) => {
    const run = (await tx.get<YpWorkflowRun>("run", runId))!;
    run.budgetMicros =
      run.spentMicros +
      tokenCost(inputBound, model.inputMicrosPerMillion) +
      tokenCost(model.maxOutputTokens, model.outputMicrosPerMillion);
    await tx.put("run", runId, run);
  });
  await assert.rejects(
    gateway.call(1, { ...request, id: randomUUID() }),
    /allowance|limit/,
  );
  assert.equal(calls, 1);
});
test("a provider timeout never silently retries or releases the money reservation", async () => {
  const { store } = await fixture();
  let calls = 0;
  const gateway = new ModelGateway(
    store,
    JSON.stringify([definition]),
    async () => {
      calls++;
      throw new Error("timeout");
    },
  );
  await store.transact(1, (tx) =>
    tx.put("run-models", runId, gateway.catalog()),
  );
  const request = {
    id: randomUUID(),
    runId,
    nodeId: "analyze",
    system: "",
    input: "record",
  };
  await assert.rejects(gateway.call(1, request), /timeout/);
  await assert.rejects(gateway.call(1, request), /unknown/);
  assert.equal(calls, 1);
  assert.ok(
    (await store.transact(1, async (tx) => tx.state.reservedMicros)) > 0,
  );
});

test("empty provider output remains a record error on checkpoint replay without another charge", async () => {
  const { store } = await fixture();
  for (const content of ["", " \t\n"]) {
    let calls = 0;
    const gateway = new ModelGateway(store, JSON.stringify([definition]), async () => {
      calls++;
      return { content, tokensIn: 10, tokensOut: 1 };
    });
    await store.transact(1, (tx) => tx.put("run-models", runId, gateway.catalog()));
    const request = { id: randomUUID(), runId, nodeId: "analyze", system: "", input: "record" };
    const first = await gateway.call(1, request);
    const before = await store.transact(1, async (tx) => tx.state.spentMicros);
    // Simulate a restart after settlement but before saving the record.
    const replay = await new ModelGateway(store, JSON.stringify([definition]), async () => {
      throw new Error("unexpected provider call");
    }).call(1, request);
    assert.deepEqual(replay, first);
    for (const result of [first, replay]) {
      const text = (result as { content: string }).content;
      assert.equal(text, content);
      assert.throws(() => modelJson(text), { code: "record_invalid" });
    }
    assert.equal(calls, 1);
    assert.equal(await store.transact(1, async (tx) => tx.state.spentMicros), before);
  }
});

test("incomplete model output settles its verified usage, stays blocked on replay and cannot become a successful result", async () => {
  const { store } = await fixture();
  let calls = 0;
  const raw = {
    id: "resp_incomplete",
    status: "incomplete",
    incomplete_details: { reason: "max_output_tokens" },
    service_tier: "default",
    usage: {
      input_tokens: 1000,
      output_tokens: 100,
      input_tokens_details: { cached_tokens: 200, cache_write_tokens: 0 },
    },
    output: [
      {
        type: "message",
        content: [{ type: "output_text", text: '{"truncated":' }],
      },
    ],
  };
  const gateway = new ModelGateway(
    store,
    JSON.stringify([definition]),
    async () => {
      calls++;
      return openAiProcessingReply(raw);
    },
  );
  await store.transact(1, (tx) =>
    tx.put("run-models", runId, gateway.catalog()),
  );
  const request = {
    id: randomUUID(),
    runId,
    nodeId: "analyze",
    system: "",
    input: "record",
  };
  await assert.rejects(
    gateway.call(1, request),
    /output-token limit.*Usage was recorded/,
  );
  const receipt = (await store.transact(1, (tx) =>
    tx.get<UsageReservation>("usage", request.id),
  ))!;
  assert.equal(receipt.status, "settled");
  assert.equal(receipt.actualMicros, 2500);
  assert.deepEqual(receipt.result, {
    content: '{"truncated":',
    tokensIn: 1000,
    tokensOut: 100,
    costMicros: 2500,
    providerResponseId: "resp_incomplete",
    incompleteReason: "max_output_tokens",
    requestedServiceTier: "default",
    appliedServiceTier: "default",
  });
  assert.equal(
    await store.transact(1, async (tx) => tx.state.reservedMicros),
    0,
  );
  await assert.rejects(gateway.call(1, request), /output-token limit/);
  assert.equal(calls, 1);
  assert.throws(() => openAiProcessingReply({ ...raw, usage: null }), /usage/);
  assert.throws(() => openAiProcessingReply({ ...raw, status: "in_progress" }));
});
