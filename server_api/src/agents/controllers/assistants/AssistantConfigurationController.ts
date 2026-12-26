import express, { type RequestHandler } from "express";
import log from "../../../utils/loggerTs.js";
import {
  type AssistantAccessService,
  parsePositiveInteger,
} from "../../services/assistantAccessService.js";
import { requireUser, type YpRequest } from "../../../httpTypes.js";

export class AssistantConfigurationController {
  constructor(
    private readonly assistantAccessService: AssistantAccessService,
  ) {}
  getAgentConfigurationAnswers = async (
    req: YpRequest,
    res: express.Response,
  ): Promise<void> => {
    try {
      if (!req.user) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const domainId = parsePositiveInteger(req.params.domainId);
      const subscriptionId = parsePositiveInteger(req.params.subscriptionId);
      if (!domainId || !subscriptionId) {
        res.status(400).json({ error: "Invalid request parameters" });
        return;
      }

      const subscription =
        await this.assistantAccessService.getOwnedSubscription(
          req.user.id,
          subscriptionId,
          domainId,
        );

      if (!subscription) {
        res.status(404).json({ error: "Subscription not found" });
        return;
      }

      // Extract the requiredQuestionsAnswered from subscription.configuration
      const answers =
        subscription?.configuration?.requiredQuestionsAnswered || [];

      res.status(200).json({
        success: true,
        data: answers,
      });
    } catch (error) {
      log.error("Error retrieving subscription agent configuration:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };

  submitAgentConfiguration: RequestHandler<Record<string, string>> = async (
    req: YpRequest,
    res: express.Response,
  ): Promise<void> => {
    const { requiredQuestionsAnswers } = req.body;
    const domainId = parsePositiveInteger(req.params.domainId);
    const subscriptionId = parsePositiveInteger(req.params.subscriptionId);
    if (
      !domainId ||
      !subscriptionId ||
      !Array.isArray(requiredQuestionsAnswers)
    ) {
      res.status(400).json({ error: "Invalid configuration request" });
      return;
    }

    if (!requireUser(req, res)) return;
    try {
      const subscription =
        await this.assistantAccessService.getOwnedSubscription(
          req.user.id,
          subscriptionId,
          domainId,
        );

      if (!subscription) {
        res.sendStatus(404);
        return;
      }
      subscription.configuration = {
        ...(subscription.configuration || {}),
        requiredQuestionsAnswered: requiredQuestionsAnswers,
      };
      subscription.changed("configuration", true);

      await subscription.save();
    } catch (error) {
      log.error("Error saving subscription:", error);
      res.sendStatus(500);
      return;
    }

    res.sendStatus(200);
  };
}
