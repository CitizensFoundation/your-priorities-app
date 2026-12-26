import type express from "express";

import { YpSubscription } from "../../models/subscription.js";
import log from "../../../utils/loggerTs.js";
import { requireUser, type YpRequest } from "../../../httpTypes.js";

export class SubscriptionController {
  getSubscriptions = async (req: YpRequest, res: express.Response) => {
    if (!requireUser(req, res)) return;
    try {
      const userId = req.user.id;
      const subscriptions = await YpSubscription.findAll({
        where: { user_id: userId },
      });
      res.json(subscriptions);
    } catch (error) {
      log.error("Error fetching subscriptions:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };

  cancelSubscription = async (req: YpRequest, res: express.Response) => {
    if (!requireUser(req, res)) return;
    try {
      const subscriptionId = parseInt(req.params.subscriptionId);
      const userId = req.user.id;

      const subscription = await YpSubscription.findOne({
        where: { id: subscriptionId, user_id: userId },
      });
      if (!subscription) {
        res.status(404).json({ error: "Subscription not found" });
        return;
      }

      subscription.status = "cancelled";
      await subscription.save();

      res.status(200).json({ message: "Subscription cancelled successfully" });
    } catch (error) {
      log.error("Error cancelling subscription:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };

  updateSubscription = async (req: YpRequest, res: express.Response) => {
    if (!requireUser(req, res)) return;
    try {
      const subscriptionId = parseInt(req.params.subscriptionId);
      const userId = req.user.id;
      const updates = req.body;

      const subscription = await YpSubscription.findOne({
        where: { id: subscriptionId, user_id: userId },
      });
      if (!subscription) {
        res.status(404).json({ error: "Subscription not found" });
        return;
      }

      // Apply updates (validate as necessary)
      Object.assign(subscription, updates);
      await subscription.save();

      res.status(200).json(subscription);
    } catch (error) {
      log.error("Error updating subscription:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };
}
