import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze } from "../src/controllers/allOurIdeas/analysis.js";
import { Pairwise } from "../src/controllers/allOurIdeas/pairwise.js";

async function requestAnalysis({
  range = 3,
  questionStatus = 200,
  choicesStatus = 200,
  activeChoices = 9,
  cached = true,
  requestId = undefined as unknown,
} = {}) {
  const requests: string[] = [];
  const errors: string[] = [];
  const aiCalls: unknown[][] = [];
  const fetch = async (url: string) => {
    requests.push(url);
    const choices = url.includes("/choices.json");
    const status = choices ? choicesStatus : questionStatus;
    return {
      status,
      ok: status === 200,
      statusText: status === 200 ? "OK" : "Upstream failure",
      async json() {
        assert.equal(
          status,
          200,
          "Failed responses must be checked before JSON parsing",
        );
        return choices
          ? [
              {
                id: 7,
                data: JSON.stringify({ content: "One answer", choiceId: 7 }),
              },
            ]
          : { choices_count: activeChoices + 1, inactive_choices_count: 1 };
      },
    };
  };
  const response = await analyze(
    {
      groupId: "1",
      analysisIndex: "0",
      analysisTypeIndex: "0",
      requestId,
      redis: {
        get: async () => (cached ? "Cached analysis" : null),
        setEx: async () => {},
      },
    },
    {
      client: new Pairwise(fetch, "http://pairwise.test"),
      load: async () => ({
        questionId: 52,
        analyses: [
          {
            ideasIdsRange: range,
            analysisTypes: [
              { contextPrompt: "Summarize", label: "Main points" },
            ],
          },
        ],
      }),
      generate: async (...args) => {
        aiCalls.push(args);
      },
      report: (error) =>
        errors.push(error instanceof Error ? error.message : String(error)),
    },
  );
  return { requests, errors, aiCalls, response };
}

test("top-answer analysis succeeds without requesting question metadata", async () => {
  const result = await requestAnalysis({ questionStatus: 503 });
  assert.equal(result.response.code, 200);
  assert.equal(result.response.body.cachedAnalysis, "Cached analysis");
  assert.equal(
    result.response.body.selectedChoices[0].data.content,
    "One answer",
  );
  assert.equal(result.requests.length, 1);
  assert.match(
    result.requests[0],
    /choices\.json\?all=1&show_all=true&limit=3&offset=0$/,
  );
  assert.equal(result.aiCalls.length, 0);
});

test("bottom-answer analysis fetches only counts and selects the correct offset", async () => {
  const result = await requestAnalysis({ range: -3 });
  assert.equal(result.response.code, 200);
  assert.equal(result.requests[0], "http://pairwise.test/questions/52.json");
  assert.match(result.requests[1], /offset=6$/);
});

test("bottom-answer offsets never become negative", async () => {
  const result = await requestAnalysis({ range: -3, activeChoices: 2 });
  assert.equal(result.response.code, 200);
  assert.match(result.requests[1], /offset=0$/);
});

test("failed bottom-answer metadata requests log the upstream HTTP status", async () => {
  const result = await requestAnalysis({ range: -3, questionStatus: 503 });
  assert.equal(result.response.code, 500);
  assert.equal(result.requests.length, 1);
  assert.match(result.errors[0], /Pairwise question 52.*HTTP 503/);
});

test("failed choice requests log their HTTP status before JSON parsing", async () => {
  const result = await requestAnalysis({ choicesStatus: 401 });
  assert.equal(result.response.code, 500);
  assert.match(result.errors[0], /Pairwise choices for question 52.*HTTP 401/);
});

test("uncached top-answer analysis starts generation without a question request", async () => {
  const result = await requestAnalysis({ cached: false, questionStatus: 503 });
  assert.equal(result.response.code, 200);
  assert.equal(result.requests.length, 1);
  assert.equal(result.aiCalls.length, 1);
  assert.equal(result.aiCalls[0][0], 52);
  assert.equal(result.aiCalls[0][5], "English");
  assert.equal(result.aiCalls[0][6], "Top 3 answers");
  assert.equal(result.aiCalls[0][8], "aoi-analysis-0-0");
});

test("generation uses an attempt-specific stream token when a request ID is supplied", async () => {
  const firstId = "315d6ec2-b366-4b13-8e1a-c8309f529400";
  const secondId = "315d6ec2-b366-4b13-8e1a-c8309f529401";
  const first = await requestAnalysis({ cached: false, requestId: firstId });
  const second = await requestAnalysis({ cached: false, requestId: secondId });
  assert.equal(first.response.code, 200);
  assert.equal(second.response.code, 200);
  assert.equal(first.aiCalls[0][8], `aoi-analysis-0-0-${firstId}`);
  assert.equal(second.aiCalls[0][8], `aoi-analysis-0-0-${secondId}`);
});

for (const requestId of [
  "",
  "bad/token",
  "x".repeat(65),
  ["multiple", "values"],
]) {
  test(`invalid request IDs are rejected before fetching or generating: ${JSON.stringify(requestId)}`, async () => {
    const result = await requestAnalysis({ cached: false, requestId });
    assert.equal(result.response.code, 400);
    assert.equal(result.requests.length, 0);
    assert.equal(result.aiCalls.length, 0);
  });
}

test("opaque hexadecimal fallback IDs are accepted for HTTP-origin browsers", async () => {
  const requestId = "fd91d0b431fb1f6d91ee34797c2b0118";
  const result = await requestAnalysis({ cached: false, requestId });
  assert.equal(result.response.code, 200);
  assert.equal(result.aiCalls[0][8], `aoi-analysis-0-0-${requestId}`);
});
