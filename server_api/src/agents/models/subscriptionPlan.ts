import type { BelongsTo, HasMany } from "../../models/associations.js";
import {
  DataTypes,
  agentKeys,
  defineAgent,
  type ProductRecord,
} from "./definition.js";
import type { YpAgentProduct } from "./agentProduct.js";
import type { YpAgentProductBoosterPurchase } from "./agentProductBoosterPurchase.js";
import type { YpSubscription } from "./subscription.js";

export interface SubscriptionPlanFields {
  agent_product_id: number;
  name: string;
  description: string | null;
  configuration: YpSubscriptionPlanConfiguration & {
    structuredAnswersOverride?: YpStructuredAnswer[];
    booster_runs_available?: number;
  };
}
export interface YpSubscriptionPlan
  extends
    ProductRecord<SubscriptionPlanFields>,
    BelongsTo<"AgentProduct", YpAgentProduct, "named">,
    HasMany<"Subscriptions", "Subscription", YpSubscription, "named">,
    HasMany<
      "BoosterPurchases",
      "BoosterPurchase",
      YpAgentProductBoosterPurchase,
      "named"
    > {}

export const YpSubscriptionPlan = defineAgent<YpSubscriptionPlan>(
  "YpSubscriptionPlan",
  "subscription_plans",
  {
    ...agentKeys,
    agent_product_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: "agent_products",
        key: "id",
      },
      onDelete: "CASCADE",
    },
    name: { type: DataTypes.STRING(256), allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: true },
    configuration: { type: DataTypes.JSONB, allowNull: false },
  },
  [{ fields: ["uuid"], unique: true }, { fields: ["name"] }],
);
