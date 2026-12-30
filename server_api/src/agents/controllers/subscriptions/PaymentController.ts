import type express from "express";
import type { SubscriptionManager } from "../../managers/subscriptionManager.js";
import type Stripe from "stripe";
import log from "../../../utils/loggerTs.js";
import { requireUser, type YpRequest } from "../../../httpTypes.js";

export class PaymentController {
  constructor(
    private readonly subscriptionManager: SubscriptionManager,
    private readonly stripe: Stripe,
  ) {}
  createPaymentIntent = async (req: YpRequest, res: express.Response) => {
    if (!requireUser(req, res)) return;
    try {
      const userId = req.user.id;
      const { planIds, paymentMethodId } = req.body;

      if (!planIds || !paymentMethodId) {
        res.status(400).json({
          error: "planIds, and paymentMethodId are required",
        });
        return;
      }

      const result = await this.subscriptionManager.createSubscriptions(
        userId,
        planIds,
        paymentMethodId,
      );

      res.status(200).json({
        clientSecret: result.clientSecret,
        subscriptionId: result.subscriptionId,
      });
      return;
    } catch (error) {
      log.error("Error creating payment intent:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };

  handleWebhook = async (req: YpRequest, res: express.Response) => {
    const sig = req.headers["stripe-signature"];

    try {
      if (!sig) {
        throw new Error("No Stripe signature found");
      }

      const event = this.stripe.webhooks.constructEvent(
        req.body,
        sig,
        process.env.STRIPE_WEBHOOK_SECRET!,
      );

      switch (event.type) {
        case "payment_intent.succeeded":
          const paymentIntent = event.data.object as Stripe.PaymentIntent;
          await this.subscriptionManager.handleSuccessfulPayment(
            paymentIntent.id,
          );
          break;

        case "payment_intent.payment_failed":
          const failedPayment = event.data.object as Stripe.PaymentIntent;
          // You might want to implement handling failed payments
          log.error("Payment failed:", failedPayment.id);
          break;

        // Add other event types as needed
      }

      res.json({ received: true });
    } catch (error) {
      log.error("Webhook error:", error);
      res.status(400).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  };
}
