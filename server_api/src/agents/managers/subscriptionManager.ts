// SubscriptionManager.ts

import {
  YpSubscriptionPlan,
  YpSubscription,
  YpAgentProduct,
  YpAgentProductRun,
  YpAgentProductBundle,
} from "../models/registry.js";

import { copyCommunityOnlyGroups } from "../../utils/copy_utils.js";

import Stripe from "stripe";
import { applyPaidPlans } from "./paidSubscriptions.js";
import { PsAgentConnector } from "@policysynth/agents/dbModels/agentConnector.js";
import { PsAgent } from "@policysynth/agents/dbModels/agent.js";
import { PsAgentClass, PsAiModel } from "@policysynth/agents/dbModels/index.js";
import { NotificationAgentQueueManager } from "./notificationAgentQueueManager.js";
import WebSocket from "ws";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export class SubscriptionManager {
  // Get available subscription plans
  async getPlans() {
    try {
      const plans = await YpSubscriptionPlan.findAll({
        attributes: {
          exclude: ["created_at", "updated_at"],
        },
        include: [
          {
            model: YpAgentProduct,
            as: "AgentProduct",
            attributes: {
              exclude: ["created_at", "updated_at"],
            },
            include: [
              {
                model: YpAgentProductBundle,
                as: "AgentBundles",
                attributes: {
                  exclude: ["created_at", "updated_at"],
                },
              },
            ],
          },
        ],
      });
      return plans;
    } catch (error) {
      throw new Error(`Error fetching subscription plans: ${message(error)}`);
    }
  }

  async cloneCommunityTemplate(
    communityTemplateId: number,
    toDomainId: number
  ) {
    return copyCommunityOnlyGroups(communityTemplateId, toDomainId);
  }

  async cloneCommunityWorkflowTemplate(
    agentProduct: Pick<YpAgentProduct, "configuration">,
    domainId: number,
    currentUser: Pick<YpUserData, "id">
  ): Promise<{
    workflow: YpAgentRunWorkflowConfiguration;
    requiredQuestions?: YpStructuredQuestionData[];
  }> {
    log.info("cloneCommunityWorkflowTemplate", agentProduct, domainId);
    const newCommunity = await this.cloneCommunityTemplate(
      agentProduct.configuration.templateWorkflowCommunityId,
      domainId
    );

    const groups = await models.Group.findAll({
      where: {
        community_id: newCommunity.id,
      },
    });

    // Find the workflow group
    const workflowGroup = groups.find(
      (group) => group.configuration?.groupType == 3
    );

    if (!workflowGroup?.configuration?.agents) {
      throw new Error("Workflow group not found");
    }

    // Get the top level agent ID from the workflow group configuration
    const topLevelAgentId =
      workflowGroup.configuration?.agents?.topLevelAgentId;
    if (!topLevelAgentId) {
      throw new Error(
        "Top level agent ID not found in workflow group configuration"
      );
    }

    const userInstance = await models.User.findByPk(currentUser.id);
    if (!userInstance) {
      throw new Error("User not found");
    }

    const hasCommunityUser = await newCommunity.hasCommunityUser(userInstance);
    if (!hasCommunityUser) {
      await newCommunity.addCommunityUser(userInstance);
      log.info("Added current user as community user", userInstance.id);
    } else {
      log.info("Community already has the user as user", userInstance.id);
    }

    for (const group of groups) {
      const hasGroupAdmin = await group.hasGroupAdmin(userInstance);
      if (!hasGroupAdmin) {
        await group.addGroupAdmin(userInstance);
        log.info("Added current user as group admin", userInstance.id);
      } else {
        log.info("Group already has the user as admin", userInstance.id);
      }

      const hasGroupUser = await group.hasGroupUser(userInstance);
      if (!hasGroupUser) {
        await group.addGroupUser(userInstance);
        log.info("Added current user as group user", userInstance.id);
      } else {
        log.info("Group already has the user as user", userInstance.id);
      }
    }

    // Create a map of old group IDs to new group IDs
    const groupIdMap = newCommunity.groupMapping;

    // Get the original top level agent and all its sub-agents
    const originalTopLevelAgent = await PsAgent.findByPk(topLevelAgentId, {
      include: [
        {
          model: PsAgentClass,
          as: "Class",
          attributes: {
            exclude: ["created_at", "updated_at"],
          },
        },
        {
          model: PsAgent,
          as: "SubAgents",
          include: [
            {
              model: PsAgentClass,
              as: "Class",
              attributes: {
                exclude: ["created_at", "updated_at"],
              },
            },
            {
              model: PsAiModel,
              as: "AiModels",
            },
            {
              model: PsAgentConnector,
              as: "InputConnectors",
            },
            {
              model: PsAgentConnector,
              as: "OutputConnectors",
            },
          ],
        },
      ],
    });

    if (!originalTopLevelAgent) {
      throw new Error("Original top level agent not found");
    }

    // Create a map to store agentClassUuid to new agent ID mappings
    const agentUuidMap = new Map<string, number>();
    const { user_id, class_id, configuration } = originalTopLevelAgent;

    // Clone the top level agent and store its mapping
    const clonedTopLevelAgent = await PsAgent.create({
      user_id,
      class_id,
      configuration,
      group_id: workflowGroup.id,
      parent_agent_id: undefined,
    });

    log.info("clonedTopLevelAgent", clonedTopLevelAgent);

    if (originalTopLevelAgent.Class?.class_base_id) {
      log.info(
        "Setting agentUuidMap",
        originalTopLevelAgent.Class.class_base_id,
        clonedTopLevelAgent.id
      );
      agentUuidMap.set(
        originalTopLevelAgent.Class.class_base_id,
        clonedTopLevelAgent.id
      );
    }

    const agentInputConnectorGroupsIds = new Map<number, number>();
    const agentOutputConnectorGroupsIds = new Map<number, number>();

    // Clone sub-agents and their connectors
    for (const subAgent of originalTopLevelAgent.SubAgents ?? []) {
      const { user_id, class_id, configuration } = subAgent;

      const clonedSubAgent = await PsAgent.create({
        user_id,
        class_id,
        configuration,
        group_id: workflowGroup.id,
        parent_agent_id: clonedTopLevelAgent.id,
      });

      // Store the mapping of agentClassUuid to new agent ID
      if (subAgent.Class?.class_base_id) {
        agentUuidMap.set(subAgent.Class.class_base_id, clonedSubAgent.id);
      }

      log.info("agentUuidMap", agentUuidMap);

      const subAgentAiModels = await subAgent.getAiModels();
      if (subAgentAiModels && subAgentAiModels.length > 0) {
        await clonedSubAgent.setAiModels(subAgentAiModels);
      }

      const cloneConnectors = async (
        connectors: PsAgentConnectorAttributes[] | undefined,
        groupIds: Map<number, number>,
        add: (connector: PsAgentConnector) => Promise<void>
      ) => {
        for (const { class_id, configuration } of connectors ?? []) {
          const config = { ...configuration };
          const mapped = groupIdMap.get(config.groupId);
          if (mapped !== undefined) {
            config.groupId = mapped;
            groupIds.set(clonedSubAgent.id, mapped);
          }
          const copy = await PsAgentConnector.create({
            user_id: clonedSubAgent.user_id,
            group_id: workflowGroup.id,
            class_id,
            configuration: config,
          });
          await add(copy);
        }
      };
      await cloneConnectors(
        subAgent.InputConnectors,
        agentInputConnectorGroupsIds,
        (connector) => clonedSubAgent.addInputConnector(connector)
      );
      await cloneConnectors(
        subAgent.OutputConnectors,
        agentOutputConnectorGroupsIds,
        (connector) => clonedSubAgent.addOutputConnector(connector)
      );
    }

    // Update the workflow group configuration
    workflowGroup.configuration.agents.topLevelAgentId = clonedTopLevelAgent.id;
    log.info(
      `Set top level agent id to ${clonedTopLevelAgent.id} for workflow group ${workflowGroup.id}`
    );

    workflowGroup.changed("configuration", true);
    await workflowGroup.save();

    if (agentProduct.configuration.structuredAnswersOverride) {
      for (const override of agentProduct.configuration
        .structuredAnswersOverride) {
        // Apply overrides to all agents in the workflow
        for (const agent of [
          ...(originalTopLevelAgent.SubAgents ?? []),
          originalTopLevelAgent,
        ]) {
          log.info("update answers for agent", agent);
          if (agent.configuration?.answers) {
            const answerIndex = agent.configuration.answers.findIndex(
              (a) => a.uniqueId === override.uniqueId
            );
            if (answerIndex !== -1) {
              log.info(
                "update answers for agent",
                agent.configuration.answers[answerIndex],
                override
              );
              agent.configuration.answers[answerIndex] = {
                ...agent.configuration.answers[answerIndex],
                ...override,
              };
            }
          }
        }
      }
    }

    // Update workflow steps with new agent IDs
    const updatedWorkflow = { ...agentProduct.configuration.workflow };
    updatedWorkflow.steps = agentProduct.configuration.workflow.steps.map(
      (step) => {
        const newStep = { ...step };
        if (step.agentClassUuid && agentUuidMap.has(step.agentClassUuid)) {
          newStep.agentId = agentUuidMap.get(step.agentClassUuid);
        } else if (step.agentClassUuid) {
          log.error(
            "agentClassUuid not found in agentUuidMap",
            step.agentClassUuid
          );
        }

        if (newStep.type === "engagmentFromInputConnector" && newStep.agentId) {
          newStep.groupId = agentInputConnectorGroupsIds.get(newStep.agentId);
        } else if (
          newStep.type === "engagmentFromOutputConnector" &&
          newStep.agentId
        ) {
          newStep.groupId = agentOutputConnectorGroupsIds.get(newStep.agentId);
        }
        return newStep;
      }
    );

    updatedWorkflow.workflowGroupId = workflowGroup.id;

    log.info("updatedWorkflow", updatedWorkflow);

    return {
      workflow: updatedWorkflow,
      requiredQuestions: agentProduct.configuration.requiredStructuredQuestions,
    };
  }

  // Create subscriptions for a user
  async createSubscriptions(
    userId: number,
    planIds: number[],
    paymentMethodId: string | null
  ): Promise<{
    clientSecret?: string;
    subscriptionId?: string;
    freeSubscription?: boolean;
  }> {
    try {
      let totalAmount = 0;
      const currency = "usd";

      // Calculate total amount to charge
      for (let i = 0; i < planIds.length; i++) {
        const plan = await YpSubscriptionPlan.findByPk(planIds[i]);
        if (!plan) {
          throw new Error(`Subscription plan with ID ${planIds[i]} not found`);
        }
        totalAmount += Number(plan.configuration.amount) * 100;
      }

      // If total amount is 0, return early indicating free subscription
      if (totalAmount === 0) {
        return { freeSubscription: true };
      }

      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
        apiVersion: "2026-11-18.endive",
      });

      // Create a PaymentIntent with Stripe
      const paymentIntent = await stripe.paymentIntents.create({
        amount: totalAmount,
        currency: currency,
        payment_method: paymentMethodId ?? undefined,
        confirmation_method: "manual",
        confirm: false,
        allowed_payment_method_types: ["card"],
        description: "Subscription Purchase",
        metadata: {
          userId: userId.toString(),
          planIds: planIds.join(","),
        },
      });

      // Return the client secret for frontend confirmation
      return {
        clientSecret: paymentIntent.client_secret!,
        subscriptionId: paymentIntent.id,
      };
    } catch (error) {
      if (error instanceof Stripe.errors.StripeCardError) {
        throw new Error(`Payment failed: ${error.message}`);
      } else if (error instanceof Stripe.errors.StripeInvalidRequestError) {
        throw new Error(`Invalid payment request: ${error.message}`);
      } else {
        throw new Error(`Error creating subscriptions: ${message(error)}`);
      }
    }
  }

  // Add a new method to handle successful payments
  async handleSuccessfulPayment(
    paymentIntentId: string
  ): Promise<YpSubscription[]> {
    try {
      const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
        apiVersion: "2026-11-18.endive",
      });

      const paymentIntent =
        await stripe.paymentIntents.retrieve(paymentIntentId);

      return await applyPaidPlans(paymentIntent);
    } catch (error) {
      throw new Error(`Error processing successful payment: ${message(error)}`);
    }
  }

  // Start an agent run
  async startAgentRun(
    subscriptionId: number,
    wsClients: Map<string, WebSocket>,
    wsClientId: string,
    currentUser: Pick<YpUserData, "id">
  ) {
    try {
      // Check if the subscription is active
      const subscription = await YpSubscription.findByPk(subscriptionId, {
        attributes: {
          exclude: ["created_at", "updated_at"],
        },
        include: [
          {
            model: YpSubscriptionPlan,
            as: "Plan",
            attributes: {
              exclude: ["created_at", "updated_at"],
            },
          },
          {
            model: YpAgentProduct,
            as: "AgentProduct",
            attributes: {
              exclude: ["created_at", "updated_at"],
            },
          },
        ],
      });

      if (!subscription || subscription.status !== "active") {
        throw new Error("Subscription is not active");
      }

      if (!subscription.AgentProduct)
        throw new Error("Missing subscription product");

      if (!subscription.Plan) throw new Error("Subscription plan not found");

      const workflowAndRequiredQuestions =
        await this.cloneCommunityWorkflowTemplate(
          subscription.AgentProduct,
          subscription.domain_id,
          currentUser
        );

      // Create a new agent product run
      const agentRun = await YpAgentProductRun.create({
        subscription_id: subscription.id,
        start_time: new Date(),
        workflow: workflowAndRequiredQuestions.workflow,
        status: "ready",
      });

      // Update runs used
      // Usage limits are advisory for now. Keep tracking without blocking a run.
      const runs_used = (subscription.metadata?.runs_used ?? 0) + 1;
      if (runs_used > subscription.Plan.configuration.max_runs_per_cycle)
        log.error("Maximum runs per cycle exceeded");
      await subscription.update({
        metadata: { ...subscription.metadata, runs_used },
      });

      return { agentRun, subscription };
    } catch (error) {
      throw new Error(`Error starting agent run: ${message(error)}`);
    }
  }

  async startFirstAgent(
    agentProductRun: YpAgentProductRun,
    wsClients: Map<string, WebSocket>,
    wsClientId: string
  ): Promise<boolean> {
    const workflow = agentProductRun.workflow;
    if (!workflow) {
      throw new Error("Workflow not found");
    }
    const firstStep = workflow.steps[0];
    const agentId = firstStep?.agentId;
    if (!agentId) {
      throw new Error("Agent ID not found in the first step");
    }

    const agentQueueManager = new NotificationAgentQueueManager(wsClients);

    try {
      const success = await agentQueueManager.startAgentProcessingWithWsClient(
        agentId,
        agentProductRun.id,
        wsClientId
      );
      return !!success;
    } catch (error) {
      log.error("Error starting agent processing:", error);
      return false;
    }
  }

  // Stop an agent run
  async stopAgentRun(agentProductRunId: number): Promise<void> {
    try {
      const agentProductRun =
        await YpAgentProductRun.findByPk(agentProductRunId);
      if (!agentProductRun || agentProductRun.status !== "running") {
        throw new Error("Agent run is not running");
      }

      agentProductRun.end_time = new Date();
      agentProductRun.status = "completed";
      agentProductRun.duration = Math.floor(
        (agentProductRun.end_time.getTime() -
          agentProductRun.start_time.getTime()) /
          1000
      ); // Duration in seconds

      await agentProductRun.save();
    } catch (error) {
      throw new Error(`Error stopping agent run: ${message(error)}`);
    }
  }
}
