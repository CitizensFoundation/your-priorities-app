import type express from "express";
import { YpSubscription } from "../../models/subscription.js";
import log from "../../../utils/loggerTs.js";
import { requireUser, type YpRequest } from "../../../httpTypes.js";

export class SubscriptionConfigurationController {
  getAgentConfigurationAnswers = async (
    req: YpRequest,
    res: express.Response,
  ) => {
    try {
      if (req.user) {
        const subscriptionId = parseInt(req.params.subscriptionId);

        // Make sure the user can only fetch their own subscription
        const subscription = await YpSubscription.findOne({
          where: {
            id: subscriptionId,
            user_id: req.user?.id,
          },
        });

        if (!subscription) {
          res.status(404).json({ error: "Subscription not found" });
          return;
        }

        // Extract the requiredQuestionsAnswered from subscription.configuration
        const answers =
          subscription.configuration?.requiredQuestionsAnswered || [];

        res.status(200).json({
          success: true,
          data: answers,
        });
        return;
      } else {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
    } catch (error) {
      log.error("Error retrieving subscription agent configuration:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };

  updateAgentConfiguration = async (req: YpRequest, res: express.Response) => {
    if (!requireUser(req, res)) return;
    try {
      const subscriptionId = parseInt(req.params.subscriptionId);
      const requiredQuestionsAnswered = req.body.requiredQuestionsAnswered;

      if (!requiredQuestionsAnswered) {
        res
          .status(400)
          .json({ error: "requiredQuestionsAnswered is required" });
        return;
      }

      const subscription = await YpSubscription.findOne({
        where: { id: subscriptionId, user_id: req.user.id },
      });

      if (!subscription) {
        res.status(404).json({ error: "Subscription not found" });
        return;
      }

      subscription.configuration!.requiredQuestionsAnswered = JSON.parse(
        requiredQuestionsAnswered,
      );

      subscription.changed("configuration", true);

      await subscription.save();

      res.status(200);
    } catch (error) {
      log.error("Error updating agent configuration:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };
}
