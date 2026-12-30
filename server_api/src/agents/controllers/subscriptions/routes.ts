import type { SubscriptionPlanController } from "./SubscriptionPlanController.js";
import type { SubscriptionConfigurationController } from "./SubscriptionConfigurationController.js";
import type { SubscriptionController } from "./SubscriptionController.js";
import type { SubscriptionRunController } from "./SubscriptionRunController.js";
import type { PaymentController } from "./PaymentController.js";
import auth from "../../../authorization.cjs";
import express from "express";

interface Actions {
  plans: SubscriptionPlanController;
  configuration: SubscriptionConfigurationController;
  subscriptions: SubscriptionController;
  runs: SubscriptionRunController;
  payments: PaymentController;
}

export function registerSubscriptionRoutes(
  router: express.Router,
  { configuration, subscriptions, runs, payments, plans }: Actions,
) {
  router.get("/plans", plans.getPlans);
  router.post("/", plans.createSubscriptions);
  router.post("/:subscriptionId/start", runs.startAgentRun);
  router.post("/:subscriptionId/stop", runs.stopAgentRun);

  // Additional routes
  router.get(
    "/",
    auth.can("view subscriptions"),
    subscriptions.getSubscriptions,
  );

  router.delete("/:subscriptionId", subscriptions.cancelSubscription);
  router.put("/:subscriptionId", subscriptions.updateSubscription);

  router.put(
    "/:subscriptionId/updateAgentConfiguration",
    configuration.updateAgentConfiguration,
  );

  router.get(
    "/:subscriptionId/getConfigurationAnswers",
    configuration.getAgentConfigurationAnswers,
  );

  // Add new payment-related routes
  router.post("/stripe-create-payment-intent", payments.createPaymentIntent);
  router.post(
    "/stripe-webhook",
    express.raw({ type: "application/json" }),
    payments.handleWebhook,
  );
}

export function registerSecureSubscriptionRoutes(
  router: express.Router,
  { configuration, subscriptions, runs, payments, plans }: Actions,
) {
  router.get("/plans", auth.can("view subscriptions"), plans.getPlans);
  router.post("/", auth.can("create subscriptions"), plans.createSubscriptions);

  router.put(
    "/:subscriptionId/updateAgentConfiguration",
    auth.can("edit subscriptions"),
    configuration.updateAgentConfiguration,
  );

  router.get(
    "/:subscriptionId/getConfigurationAnswers",
    auth.can("view subscriptions"),
    configuration.getAgentConfigurationAnswers,
  );

  router.post(
    "/:subscriptionId/start",
    auth.can("edit subscriptions"),
    runs.startAgentRun,
  );
  router.post(
    "/:subscriptionId/stop",
    auth.can("edit subscriptions"),
    runs.stopAgentRun,
  );

  // Additional routes
  router.get(
    "/",
    auth.can("view subscriptions"),
    subscriptions.getSubscriptions,
  );

  router.delete(
    "/:subscriptionId",
    auth.can("edit subscriptions"),
    subscriptions.cancelSubscription,
  );
  router.put(
    "/:subscriptionId",
    auth.can("edit subscriptions"),
    subscriptions.updateSubscription,
  );

  // Add new payment-related routes
  router.post(
    "/stripe-create-payment-intent",
    auth.can("create subscriptions"),
    payments.createPaymentIntent,
  );
  router.post(
    "/stripe-webhook",
    express.raw({ type: "application/json" }),
    payments.handleWebhook,
  );
}
