import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Sequelize, type QueryInterface } from "sequelize";
import type { WorkerFixture } from "./workers/index.js";
import { workspace } from "../src/liveWorkflows/tests/memoryStore.js";
import { migrateLiveWorkflows } from "../src/liveWorkflows/migrate.js";
import { SequelizeWorkflowStore } from "../src/liveWorkflows/store.js";

export async function checkModelQueries({
  ctx,
  db,
  domain,
  group,
  user,
}: WorkerFixture) {
  await ctx.test(
    "workflow rows retain the state, document key and event envelope",
    async () => {
      await migrateLiveWorkflows(db.sequelize);
      const store = new SequelizeWorkflowStore(db.sequelize);
      await store.create(workspace(group.id));
      assert.ok((await store.groups()).includes(group.id));
      await store.transact(group.id, async (tx) => {
        await tx.put("example", "one", { title: "First" });
        await tx.put("example", "one", { title: "Second" });
        await tx.emit("updated", { title: "Second" }, "one");
      });
      await store.transact(group.id, async (tx) => {
        assert.equal(tx.state.nextEvent, 1);
        assert.deepEqual(await tx.get("example", "one"), { title: "Second" });
        assert.deepEqual(await tx.list("example"), [{ title: "Second" }]);
        await tx.emit("updated", { title: "Duplicate" }, "one");
      });
      const [event] = await store.events(group.id, 0);
      assert.equal(event.seq, 1);
      assert.deepEqual(event.data, { title: "Second" });
      assert.deepEqual(await store.events(group.id, 1), []);
    },
  );

  await ctx.test(
    "agent products, subscription plans, conversations and runs use the migrated columns",
    async () => {
      // Execute the original migrations so model.sync cannot mask a nonexistent foreign key.
      const require = createRequire(import.meta.url);
      for (const name of [
        "zzzzz_create_agent_runs",
        "zzzzzz_create_agent_runs_fix",
        "zzzzzzz_create_trees",
      ]) {
        const migration: {
          up(query: QueryInterface, sql: typeof Sequelize): Promise<void>;
        } = require("../migrations/" + name + ".cjs");
        await migration.up(db.sequelize.getQueryInterface(), Sequelize);
      }
      const { sequelize } =
        await import("@policysynth/agents/dbModels/sequelize.js");
      try {
        assert.equal(
          sequelize.getDatabaseName(),
          db.sequelize.getDatabaseName(),
        );
        const agent = await import("../src/agents/models/registry.js");
        for (const model of Object.values(agent)) {
          const columns = await db.sequelize
            .getQueryInterface()
            .describeTable(model.tableName);
          for (const [key, column] of Object.entries(model.rawAttributes)) {
            const label = model.tableName + "." + key;
            const migrated = columns[column.field ?? key];
            assert.ok(migrated, label);
            assert.equal(
              migrated.allowNull,
              !column.primaryKey && column.allowNull !== false,
              label,
            );
          }
        }
        const workflow = { steps: [], currentStepIndex: 0 };
        const owner = {
          user_id: user.id,
          domain_id: domain.id,
          group_id: group.id,
        };
        const product = await agent.YpAgentProduct.create({
          ...owner,
          name: "Fixture",
          configuration: {
            workflow,
            templateWorkflowCommunityId: 1,
            structuredAnswersOverride: [],
            requiredStructuredQuestions: [],
          },
        });
        const bundle = await agent.YpAgentProductBundle.create({
          name: "Fixture bundle",
        });
        await product.addAgentBundle(bundle.id);
        const plan = await agent.YpSubscriptionPlan.create({
          agent_product_id: product.id,
          name: "Fixture plan",
          configuration: {
            amount: 25,
            currency: "USD",
            billing_cycle: "monthly",
            type: "paid",
            max_runs_per_cycle: 2,
            boosters: [],
            requiredStructuredQuestions: [],
          },
        });
        const { applyPaidPlans } =
          await import("../src/agents/managers/paidSubscriptions.js");
        const payment = {
          id: "test-receipt",
          status: "succeeded" as const,
          metadata: { userId: String(user.id), planIds: String(plan.id) },
        };
        await assert.rejects(
          applyPaidPlans({ ...payment, status: "canceled" }),
          /not successful/,
        );
        await assert.rejects(
          applyPaidPlans({
            ...payment,
            metadata: {
              ...payment.metadata,
              planIds: plan.id + "," + (plan.id + 1),
            },
          }),
          /plan or product not found/,
        );
        assert.equal(await agent.YpSubscription.count(), 0);
        const [[subscription], [retry]] = await Promise.all([
          applyPaidPlans(payment),
          applyPaidPlans(payment),
        ]);
        assert.equal(subscription.id, retry.id);
        assert.equal(subscription.domain_id, domain.id);
        assert.equal(subscription.agent_product_id, product.id);
        assert.equal(await agent.YpSubscription.count(), 1);
        const conversation = await agent.YpWorkflowConversation.create({
          agentProductId: product.id,
          userId: user.id,
        });
        assert.equal(conversation.userId, user.id);
        assert.equal(
          (await conversation.getAgentProduct({ attributes: ["id"] }))?.id,
          product.id,
        );
        const run = await agent.YpAgentProductRun.create({
          subscription_id: subscription.id,
          workflow,
          workflowId: conversation.id,
        });
        const { AgentProductManager } =
          await import("../src/agents/managers/agentProductManager.js");
        const manager = new AgentProductManager();
        assert.deepEqual(
          (await manager.getAgentProductRuns(product.id)).map((r) => r.id),
          [run.id],
        );
        assert.deepEqual(await manager.getAgentProductRuns(product.id + 1), []);
        const { NotificationAgentQueueManager } =
          await import("../src/agents/managers/notificationAgentQueueManager.js");
        const loaded = await NotificationAgentQueueManager.getAgentRun(run.id);
        assert.equal(
          loaded?.Subscription?.Plan?.AgentProduct?.AgentBundles?.[0].id,
          bundle.id,
        );
        // The transition itself does not need a queue connection.
        await NotificationAgentQueueManager.prototype.advanceWorkflowStepOrCompleteAgentRun(
          run.id,
          "completed",
          "test",
        );
        await run.reload();
        assert.equal(run.status, "completed");
        assert.ok(run.end_time instanceof Date);
        assert.equal(run.workflowId, conversation.id);
        assert.deepEqual(
          (await conversation.getAgentProductRuns({ attributes: ["id"] })).map(
            (row) => row.id,
          ),
          [run.id],
        );
      } finally {
        await sequelize.close();
      }
    },
  );
}
