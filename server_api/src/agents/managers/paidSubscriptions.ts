import type Stripe from "stripe";
import { sequelize } from "@policysynth/agents/dbModels/sequelize.js";
import {
  YpAgentProduct,
  YpSubscription,
  YpSubscriptionPlan,
  YpSubscriptionUser,
} from "../models/registry.js";

function nextBillingDate(cycle: YpSubscriptionBillingCycle) {
  const date = new Date();
  switch (cycle) {
    case "monthly":
      date.setMonth(date.getMonth() + 1);
      break;
    case "yearly":
      date.setFullYear(date.getFullYear() + 1);
      break;
    case "weekly":
      date.setDate(date.getDate() + 7);
      break;
    default:
      throw new Error("Invalid billing cycle");
  }
  return date;
}

// Payment metadata contains plan IDs. The plan and product supply the two
// required foreign keys, including the domain that owns the subscription.
export async function applyPaidPlans(
  payment: Pick<Stripe.PaymentIntent, "id" | "metadata" | "status">,
) {
  if (payment.status !== "succeeded") throw new Error("Payment not successful");
  const userId = Number(payment.metadata.userId);
  const planIds = payment.metadata.planIds?.split(",").map(Number);
  if (
    !planIds?.length ||
    ![userId, ...planIds].every((id) => Number.isSafeInteger(id) && id > 0)
  )
    throw new Error("Invalid subscription metadata");

  return sequelize.transaction(async (transaction) => {
    // A webhook can arrive again before the first delivery commits.
    await YpSubscriptionUser.findByPk(userId, {
      attributes: ["id"],
      transaction,
      lock: transaction.LOCK.UPDATE,
      rejectOnEmpty: true,
    });
    const receipt = {
      user_id: userId,
      payment_method: "stripe",
      transaction_id: payment.id,
    };
    const existing = await YpSubscription.findAll({
      where: receipt,
      transaction,
    });
    if (existing.length) return existing;
    const plans = await YpSubscriptionPlan.findAll({
      where: { id: planIds },
      attributes: ["id", "agent_product_id", "configuration"],
      include: [
        {
          model: YpAgentProduct,
          as: "AgentProduct",
          attributes: ["domain_id"],
          required: true,
        },
      ],
      transaction,
    });
    const byId = new Map(plans.map((plan) => [plan.id, plan]));
    return YpSubscription.bulkCreate(
      planIds.map((id) => {
        const plan = byId.get(id);
        if (!plan?.AgentProduct)
          throw new Error("Subscription plan or product not found");
        return {
          ...receipt,
          agent_product_id: plan.agent_product_id,
          domain_id: plan.AgentProduct.domain_id,
          subscription_plan_id: plan.id,
          next_billing_date: nextBillingDate(plan.configuration.billing_cycle),
        };
      }),
      { transaction },
    );
  });
}
