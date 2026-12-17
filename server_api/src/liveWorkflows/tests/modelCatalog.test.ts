import test from "node:test";
import assert from "node:assert/strict";
import { openAiGpt6Models } from "../../agents/managers/openAiGpt6Models.js";
import {
  builtinProcessingModels,
  processingModelDefinitions,
  processingModelSchema,
} from "../modelCatalog.js";
import { ModelGateway } from "../modelGateway.js";
import { MemoryWorkflowStore } from "./memoryStore.js";
import { fixtureModelsJson } from "./modelFixture.js";

test("workflow models use backend seeding prices and stay below its long-context price threshold", () => {
  const catalog = builtinProcessingModels("all");
  assert.equal(catalog.length, 21);
  assert.equal(builtinProcessingModels().length, 8);
  assert.equal(new Set(catalog.map((model) => model.id)).size, catalog.length);
  const seeded = openAiGpt6Models();
  assert.equal(seeded.length, catalog.length);
  for (const model of catalog) {
    const { configuration } = seeded.find(
      (entry) => entry.configuration.model === model.id,
    )!;
    assert.equal(model.inferenceType, configuration.inferenceType);
    assert.equal(
      model.apiModel ?? model.id,
      configuration.apiModel ?? configuration.model,
    );
    if (model.inferenceType) {
      const standard = catalog.find((entry) => entry.id === model.apiModel)!;
      assert.equal(
        model.standardPrices!.inputMicrosPerMillion,
        standard.inputMicrosPerMillion,
      );
      assert.equal(
        model.standardPrices!.outputMicrosPerMillion,
        standard.outputMicrosPerMillion,
      );
    }
    assert.equal(
      model.inputMicrosPerMillion,
      configuration.prices.costInTokensPerMillion! * 1e6,
    );
    assert.equal(
      model.outputMicrosPerMillion,
      configuration.prices.costOutTokensPerMillion! * 1e6,
    );
    assert.equal(
      model.cachedInputMicrosPerMillion,
      configuration.prices.costInCachedContextTokensPerMillion! * 1e6,
    );
    assert.equal(
      model.cacheWriteInputMicrosPerMillion,
      configuration.prices.costInTokensPerMillion! *
        configuration.prices.cacheWriteInputCostMultiplier! *
        1e6,
    );
    assert.ok(
      model.contextTokens < configuration.prices.longContextTokenThreshold!,
    );
    assert.ok(model.maxOutputTokens <= configuration.maxTokensOut);
    assert.equal(model.reasoning, true);
    assert.equal(model.reasoningEffort, "max");
    assert.equal(model.maxOutputTokens, 65536);
  }
  const gateway = new ModelGateway(
    new MemoryWorkflowStore(),
    JSON.stringify(catalog),
  );
  assert.ok(gateway.catalog().every((model) => !("keyEnv" in model)));
});

test("GPT-6.3 Astra uses Standard and Priority rates above and below 272K input tokens", () => {
  const models = openAiGpt6Models();
  for (const [id, input, cached, output, longInput, longCached, longOutput] of [
    ["gpt-6.3-astra", 8, 0.4, 40, 16, 0.8, 60],
    ["gpt-6.3-astra-priority", 16, 0.8, 80, 32, 1.6, 120],
  ] as const) {
    const model = models.find(({ configuration }) => configuration.model === id);
    assert.ok(model);
    const { prices } = model.configuration;
    assert.equal(prices.costInTokensPerMillion, input);
    assert.equal(prices.costInCachedContextTokensPerMillion, cached);
    assert.equal(prices.costOutTokensPerMillion, output);
    assert.equal(prices.longContextTokenThreshold, 272_001);
    assert.equal(prices.longContextCostInTokensPerMillion, longInput);
    assert.equal(prices.longContextCostInCachedContextTokensPerMillion, longCached);
    assert.equal(prices.longContextCostOutTokensPerMillion, longOutput);
  }
});

test("the default catalog exposes seeded OpenAI tiers and custom tiers need complete routing and fallback prices", (t) => {
  const previous = process.env.YP_LIVE_WORKFLOW_MODELS;
  delete process.env.YP_LIVE_WORKFLOW_MODELS;
  t.after(() => {
    if (previous === undefined) delete process.env.YP_LIVE_WORKFLOW_MODELS;
    else process.env.YP_LIVE_WORKFLOW_MODELS = previous;
  });
  assert.equal(processingModelDefinitions().length, 21);
  for (const tier of ["fast", "flex"] as const) {
    const catalog = builtinProcessingModels(tier);
    assert.equal(catalog.length, tier === "fast" ? 8 : 5);
    assert.ok(catalog.some((model) => model.apiModel === "gpt-6.1-terra"));
    for (const apiModel of ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.3-astra"]) {
      assert.equal(catalog.some((model) => model.apiModel === apiModel), tier === "fast");
    }
    for (const model of catalog) {
      assert.equal(model.provider, "openai");
      assert.equal(model.inferenceType, tier === "fast" ? "priority" : "flex");
      assert.notEqual(model.id, model.apiModel);
      assert.throws(
        () => processingModelSchema.parse({ ...model, provider: "google" }),
        /OpenAI routing/,
      );
      assert.throws(
        () =>
          processingModelSchema.parse({ ...model, standardPrices: undefined }),
        /fallback prices/,
      );
    }
  }
});

test("an explicit workflow model registry still replaces the defaults and rejects duplicate IDs", () => {
  assert.deepEqual(processingModelDefinitions("[]"), []);
  const fixture = processingModelDefinitions(fixtureModelsJson);
  assert.equal(fixture.length, 1);
  assert.throws(
    () => processingModelDefinitions(JSON.stringify([...fixture, ...fixture])),
    /unique/,
  );
  assert.throws(() => processingModelDefinitions("not-json"));
});
