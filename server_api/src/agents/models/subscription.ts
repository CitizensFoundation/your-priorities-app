import type {
  BelongsTo,
  HasMany,
  BelongsToMany,
} from "../../models/associations.js";
import {
  DataTypes,
  agentKeys,
  defineAgent,
  type ProductRecord,
} from "./definition.js";
import type { YpAgentProduct } from "./agentProduct.js";
import type { YpAgentProductRun } from "./agentProductRun.js";
import type { YpDiscount } from "./discount.js";
import type { YpSubscriptionPlan } from "./subscriptionPlan.js";
import type { YpSubscriptionUser } from "./subscriptionUser.js";

export interface SubscriptionFields {
  user_id: number;
  domain_id: number;
  agent_product_id: number;
  subscription_plan_id: number;
  start_date: Date;
  end_date: Date | null;
  next_billing_date: Date;
  status: "active" | "paused" | "cancelled" | "expired";
  payment_method: string | null;
  transaction_id: string | null;
  // Free subscriptions also store the plan settings at signup.
  configuration:
    | (YpSubscriptionConfiguration &
        Partial<YpSubscriptionPlanConfiguration> & { runs_remaining?: number })
    | null;
  metadata: (Record<string, unknown> & { runs_used?: number }) | null;
}
export interface YpSubscription
  extends
    ProductRecord<SubscriptionFields, "start_date" | "status">,
    BelongsTo<"User", YpSubscriptionUser, "named">,
    BelongsTo<"AgentProduct", YpAgentProduct, "named">,
    BelongsTo<"Plan", YpSubscriptionPlan, "named">,
    HasMany<"Runs", "Run", YpAgentProductRun, "named">,
    BelongsToMany<"Discounts", "Discount", YpDiscount> {}

export const YpSubscription = defineAgent<YpSubscription>(
  "YpSubscription",
  "subscriptions",
  {
    ...agentKeys,
    user_id: { type: DataTypes.INTEGER, allowNull: false },
    domain_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: "domains",
        key: "id",
      },
      onDelete: "CASCADE",
    },
    agent_product_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: "agent_products",
        key: "id",
      },
      onDelete: "CASCADE",
    },
    configuration: { type: DataTypes.JSONB, allowNull: true },
    subscription_plan_id: { type: DataTypes.INTEGER, allowNull: false },
    start_date: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
    end_date: { type: DataTypes.DATE, allowNull: true },
    next_billing_date: { type: DataTypes.DATE, allowNull: false },
    status: {
      type: DataTypes.ENUM("active", "paused", "cancelled", "expired"),
      allowNull: false,
      defaultValue: "active",
    },
    payment_method: { type: DataTypes.STRING(50), allowNull: true },
    transaction_id: { type: DataTypes.STRING(100), allowNull: true },
    metadata: { type: DataTypes.JSONB, allowNull: true, defaultValue: {} },
  },
  [
    { fields: ["uuid"], unique: true },
    { fields: ["user_id"] },
    { fields: ["agent_product_id"] },
    { fields: ["subscription_plan_id"] },
  ],
);
