import type { BelongsTo } from "../../models/associations.js";
import {
  DataTypes,
  agentKeys,
  defineAgent,
  type ProductRecord,
} from "./definition.js";
import type { YpAgentProduct } from "./agentProduct.js";
import type { YpDiscount } from "./discount.js";
import type { YpSubscriptionPlan } from "./subscriptionPlan.js";
import type { YpSubscriptionUser } from "./subscriptionUser.js";

export interface AgentProductBoosterPurchaseFields {
  user_id: number;
  agent_product_id: number;
  subscription_plan_id: number;
  runs_purchased: number;
  amount: string | number;
  currency: string;
  purchase_date: Date;
  payment_method: string | null;
  status: string;
  transaction_id: string | null;
  metadata: Record<string, unknown> | null;
  discount_id: number | null;
}
export interface YpAgentProductBoosterPurchase
  extends
    ProductRecord<
      AgentProductBoosterPurchaseFields,
      "purchase_date" | "currency" | "status"
    >,
    BelongsTo<"User", YpSubscriptionUser, "named">,
    BelongsTo<"AgentProduct", YpAgentProduct, "named">,
    BelongsTo<"SubscriptionPlan", YpSubscriptionPlan, "named">,
    BelongsTo<"Discount", YpDiscount, "named"> {}

export const YpAgentProductBoosterPurchase =
  defineAgent<YpAgentProductBoosterPurchase>(
    "YpAgentProductBoosterPurchase",
    "agent_product_booster_purchases",
    {
      ...agentKeys,
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      agent_product_id: { type: DataTypes.INTEGER, allowNull: false },
      subscription_plan_id: { type: DataTypes.INTEGER, allowNull: false },
      runs_purchased: { type: DataTypes.INTEGER, allowNull: false },
      amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
      currency: {
        type: DataTypes.STRING(10),
        allowNull: false,
        defaultValue: "USD",
      },
      purchase_date: {
        type: DataTypes.DATE,
        allowNull: false,
        defaultValue: DataTypes.NOW,
      },
      payment_method: { type: DataTypes.STRING(50), allowNull: true },
      status: {
        type: DataTypes.STRING(20),
        allowNull: false,
        defaultValue: "completed",
      },
      transaction_id: { type: DataTypes.STRING(100), allowNull: true },
      metadata: { type: DataTypes.JSONB, allowNull: true, defaultValue: {} },
      discount_id: { type: DataTypes.INTEGER, allowNull: true },
    },
    [
      { fields: ["uuid"], unique: true },
      { fields: ["user_id"] },
      { fields: ["agent_product_id"] },
      { fields: ["subscription_plan_id"] },
      { fields: ["discount_id"] },
    ],
  );
