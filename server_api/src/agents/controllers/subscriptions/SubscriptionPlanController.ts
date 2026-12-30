import type express from "express";
import type { SubscriptionManager } from "../../managers/subscriptionManager.js";

import log from "../../../utils/loggerTs.js";
import { requireUser, type YpRequest } from "../../../httpTypes.js";

export class SubscriptionPlanController {
  constructor(
    private readonly subscriptionManager: Pick<
      SubscriptionManager,
      "getPlans" | "createSubscriptions"
    >,
  ) {}
  getPlans = async (_req: YpRequest, res: express.Response) => {
    try {
      const plans = await this.subscriptionManager.getPlans();
      res.json(plans);
    } catch (error) {
      log.error("Error fetching plans:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };

  createSubscriptions = async (req: YpRequest, res: express.Response) => {
    if (!requireUser(req, res)) return;
    try {
      const { planIds, isFreeTrialRequest } = req.body;
      const userId = req.user.id;

      // If not a free trial request, redirect to payment intent endpoint
      if (!isFreeTrialRequest) {
        return res.status(400).json({
          error:
            "For paid subscriptions, please use /stripe-create-payment-intent instead",
        });
      }

      // Handle free trial subscription
      if (!Array.isArray(planIds) || !planIds.length) {
        return res.status(400).json({
          error: "agentProductIds and planIds are required",
        });
      }

      const result = await this.subscriptionManager.createSubscriptions(
        userId,
        planIds,
        null, // No payment method needed for free trials
      );

      res.status(201).json({
        subscriptionId: result.subscriptionId,
        message: "Free trial subscription created successfully",
      });
    } catch (error) {
      log.error("Error creating free trial subscription:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };
}
