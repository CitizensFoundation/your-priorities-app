import { SubscriptionPlanController } from "./subscriptions/SubscriptionPlanController.js";
import express from "express";
import { SubscriptionManager } from "../managers/subscriptionManager.js";
import Stripe from "stripe";
import type WebSocket from "ws";
import { SubscriptionConfigurationController } from "./subscriptions/SubscriptionConfigurationController.js";
import { SubscriptionController } from "./subscriptions/SubscriptionController.js";
import { SubscriptionRunController } from "./subscriptions/SubscriptionRunController.js";
import { PaymentController } from "./subscriptions/PaymentController.js";
import {
  registerSubscriptionRoutes,
  registerSecureSubscriptionRoutes,
} from "./subscriptions/routes.js";

export class AgentSubscriptionController {
  readonly path = "/api/subscriptions";
  readonly router = express.Router();
  private readonly subscriptionManager = new SubscriptionManager();
  constructor(private readonly wsClients: Map<string, WebSocket>) {
    this.initializeRoutes();
  }
  private actions() {
    return {
      configuration: new SubscriptionConfigurationController(),
      subscriptions: new SubscriptionController(),
      plans: new SubscriptionPlanController(this.subscriptionManager),
      runs: new SubscriptionRunController(
        this.subscriptionManager,
        this.wsClients,
      ),
      payments: new PaymentController(
        this.subscriptionManager,
        new Stripe(process.env.STRIPE_SECRET_KEY!),
      ),
    };
  }
  initializeRoutes() {
    registerSubscriptionRoutes(this.router, this.actions());
  }
  initializeRoutesSecure() {
    registerSecureSubscriptionRoutes(this.router, this.actions());
  }
}
