import "./offline.js";
import test, { after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sequelize } from "@policysynth/agents/dbModels/sequelize.js";
import { YpAgentProductRun } from "../agents/models/agentProductRun.js";
import { YpSubscription } from "../agents/models/subscription.js";
import { YpWorkflowConversation } from "../agents/models/workflowConversation.js";
import { WorkflowConversationManager } from "../agents/managers/workflowConversationManager.js";
import {
  AssistantAccessService,
  buildAssistantMemoryRedisKey,
  isUuid,
  parsePositiveInteger,
} from "../agents/services/assistantAccessService.js";

after(() => sequelize.close());

const controllerPath = path.resolve(
  import.meta.dirname,
  "../agents/controllers/assistants/routes.ts",
);
const voiceAssistantBasePath = path.resolve(
  import.meta.dirname,
  "../agents/assistants/baseAssistantWithVoice.ts",
);

type Transaction = { id: string };
type Query = {
  where: object;
  include: { where: object }[];
  lock?: string;
  transaction?: Transaction;
};

function mockRun(t: TestContext, run: ReturnType<typeof createRun>) {
  const transaction = { id: "test-transaction" };
  t.mock.method(
    sequelize,
    "transaction",
    (callback: (tx: Transaction) => Promise<unknown>) => callback(transaction),
  );
  const queries: Query[] = [];
  t.mock.method(YpAgentProductRun, "findOne", async (options: Query) => {
    queries.push(options);
    return run;
  });
  return { queries, transaction };
}

const createRun = (overrides: { status?: YpAgentProductRunStatus } = {}) => ({
  status: "running",
  end_time: undefined,
  workflow: {
    currentStepIndex: 0,
    workflowGroupId: 20,
    steps: [
      { agentId: 30, type: "agentOps" },
      { agentId: 31, type: "subAgent" },
    ],
  },
  changedFields: [] as string[],
  savedOptions: undefined as { transaction: Transaction } | undefined,
  changed(field: string) {
    this.changedFields.push(field);
  },
  async save(options: { transaction: Transaction }) {
    this.savedOptions = options;
  },
  ...overrides,
});

test("validates positive identifiers, UUIDs, and domain-isolated memory keys", () => {
  assert.equal(parsePositiveInteger("12"), 12);
  assert.equal(parsePositiveInteger("0"), null);
  assert.equal(parsePositiveInteger("12x"), null);
  assert.equal(parsePositiveInteger(1.5), null);

  const uuid = "123e4567-e89b-42d3-a456-426614174000";
  assert.equal(isUuid(uuid), true);
  assert.equal(isUuid("not-a-uuid"), false);
  assert.equal(buildAssistantMemoryRedisKey("7", uuid), `assistant:7:${uuid}`);
  assert.equal(buildAssistantMemoryRedisKey("8", uuid), `assistant:8:${uuid}`);
  assert.equal(buildAssistantMemoryRedisKey("bad", uuid), null);
});

test("scopes subscriptions by owner and domain", async (t) => {
  let query!: Query;
  t.mock.method(YpSubscription, "findOne", async (options: Query) => {
    query = options;
    return { id: 4 };
  });
  const result = await new AssistantAccessService().getOwnedSubscription(
    9,
    4,
    2,
  );
  assert.ok(result);
  assert.equal(result.id, 4);
  assert.deepEqual(query.where, { id: 4, user_id: 9, domain_id: 2 });
});

test("scopes runs by owner and rejects mismatched group or agent IDs", async (t) => {
  const run = createRun();
  const { queries } = mockRun(t, run);
  const service = new AssistantAccessService();

  assert.equal(
    await service.getOwnedRun({ userId: 9, runId: 5, groupId: 99 }),
    null,
  );
  assert.equal(
    await service.getOwnedRun({
      userId: 9,
      runId: 5,
      groupId: 20,
      agentId: 31,
      requireCurrentAgent: true,
    }),
    null,
  );
  assert.equal(
    await service.getOwnedRun({
      userId: 9,
      runId: 5,
      domainId: 2,
      groupId: 20,
      agentId: 31,
    }),
    run,
  );
  assert.deepEqual(queries[2].include[0].where, { user_id: 9, domain_id: 2 });
});

test("transitions an owned run under a row lock and advances once", async (t) => {
  const run = createRun();
  const { queries, transaction } = mockRun(t, run);

  const result = await new AssistantAccessService().transitionOwnedRun({
    userId: 9,
    runId: 5,
    groupId: 20,
    agentId: 30,
    expectedCurrentStepIndex: 0,
    status: "completed",
  });

  assert.equal(result.outcome, "updated");
  assert.equal(run.workflow.currentStepIndex, 1);
  assert.equal(run.status, "waiting_on_user");
  assert.equal(queries[0].lock, "UPDATE");
  assert.equal(queries[0].transaction, transaction);
  assert.equal(run.savedOptions?.transaction, transaction);
});

test("rejects stale transitions without mutating the run", async (t) => {
  const run = createRun();
  mockRun(t, run);

  const result = await new AssistantAccessService().transitionOwnedRun({
    userId: 9,
    runId: 5,
    groupId: 20,
    agentId: 30,
    expectedCurrentStepIndex: 1,
    status: "completed",
  });

  assert.deepEqual(result, { outcome: "conflict" });
  assert.equal(run.workflow.currentStepIndex, 0);
  assert.equal(run.savedOptions, undefined);
});

test("rejects replayed transitions after a run has stopped", async (t) => {
  const run = createRun({ status: "completed" });
  mockRun(t, run);

  const result = await new AssistantAccessService().transitionOwnedRun({
    userId: 9,
    runId: 5,
    groupId: 20,
    agentId: 30,
    expectedCurrentStepIndex: 0,
    status: "completed",
  });

  assert.deepEqual(result, { outcome: "conflict" });
  assert.equal(run.savedOptions, undefined);
});

test("workflow conversation updates are scoped to the owning user", async (t) => {
  let query!: Query;
  const conversation = {
    configuration: { running: true },
    saved: false,
    async save() {
      this.saved = true;
    },
  };
  t.mock.method(YpWorkflowConversation, "findOne", async (options: Query) => {
    query = options;
    return conversation;
  });

  const result =
    await new WorkflowConversationManager().connectToWorkflowConversation(
      8,
      42,
      { connected: true },
    );
  assert.deepEqual(query.where, { id: 8, userId: 42 });
  assert.ok(result);
  assert.deepEqual(result.configuration, { running: true, connected: true });
  assert.equal(conversation.saved, true);
});

test("route registration guards sensitive endpoints and removes obsolete ones", () => {
  const source = fs.readFileSync(controllerPath, "utf8");
  const guardedRoutes = [
    [
      "/:domainId/:subscriptionId/submitAgentConfiguration",
      "submitAgentConfiguration",
    ],
    [
      "/:domainId/:subscriptionId/getConfigurationAnswers",
      "getAgentConfigurationAnswers",
    ],
    ["/:groupId/:runId/updatedWorkflow", "getUpdatedWorkflow"],
    [
      "/:groupId/:agentId/:runId/advanceOrStopWorkflow",
      "advanceOrStopCurrentWorkflowStep",
    ],
    ["/:domainId/:agentId/:runId/getDocxReport", "getDocxReport"],
    [
      "/:domainId/workflowConversations/connect",
      "connectToWorkflowConversation",
    ],
  ];

  for (const [route, handler] of guardedRoutes) {
    const start = source.indexOf(`"${route}"`);
    const end = source.indexOf(`.${handler}`, start);
    assert.notEqual(start, -1, `missing route ${route}`);
    assert.notEqual(end, -1, `missing handler ${handler}`);
    assert.match(
      source.slice(start, end),
      /auth\.isLoggedInNoAnonymousCheck/,
      `missing login guard for ${route}`,
    );
  }

  assert.doesNotMatch(source, /\/:groupId\/:agentId\/startWorkflowAgent/);
  assert.doesNotMatch(source, /\/:groupId\/:agentId\/startNextWorkflowStep/);
  assert.doesNotMatch(source, /\/:groupId\/:agentId\/stopCurrentWorkflowStep/);
  for (const name of fs.readdirSync(path.dirname(controllerPath))) {
    if (name.endsWith(".ts"))
      assert.doesNotMatch(
        fs.readFileSync(path.join(path.dirname(controllerPath), name), "utf8"),
        /YpSubscription\.destroy/,
      );
  }
});

test("voice sessions await initialization", () => {
  const voiceAssistantSource = fs.readFileSync(voiceAssistantBasePath, "utf8");
  assert.match(voiceAssistantSource, /await this\.createVoiceBot\(\)/);
});
