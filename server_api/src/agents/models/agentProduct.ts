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
import type { Group } from "@policysynth/agents/dbModels/ypGroup.js";
import type { YpAgentProductBoosterPurchase } from "./agentProductBoosterPurchase.js";
import type { YpAgentProductBundle } from "./agentProductBundle.js";
import type { YpSubscription } from "./subscription.js";
import type { YpSubscriptionPlan } from "./subscriptionPlan.js";
import type { YpSubscriptionUser } from "./subscriptionUser.js";

export interface AgentProductFields {
  name: string;
  description: string | null;
  user_id: number;
  group_id: number | null;
  domain_id: number;
  parent_agent_product_id: number | null;
  configuration: YpAgentProductConfiguration;
  status: YpAgentProductStatus | null;
}
export interface YpAgentProduct
  extends
    ProductRecord<AgentProductFields>,
    BelongsTo<"User", YpSubscriptionUser, "named">,
    BelongsTo<"Group", Group, "named">,
    HasMany<
      "BoosterPurchases",
      "BoosterPurchase",
      YpAgentProductBoosterPurchase,
      "named"
    >,
    HasMany<"Subscriptions", "Subscription", YpSubscription, "named">,
    HasMany<
      "SubscriptionPlans",
      "SubscriptionPlan",
      YpSubscriptionPlan,
      "named"
    >,
    BelongsToMany<"AgentBundles", "AgentBundle", YpAgentProductBundle>,
    BelongsTo<"ParentAgentProduct", YpAgentProduct, "named">,
    HasMany<
      "ChildAgentProducts",
      "ChildAgentProduct",
      YpAgentProduct,
      "named"
    > {}

export const YpAgentProduct = defineAgent<YpAgentProduct>(
  "YpAgentProduct",
  "agent_products",
  {
    ...agentKeys,
    name: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    user_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    group_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    domain_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    parent_agent_product_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    configuration: {
      type: DataTypes.JSONB,
      allowNull: false,
    },
    status: {
      type: DataTypes.JSONB,
      allowNull: true,
      defaultValue: {},
    },
  },
  [
    { fields: ["uuid"], unique: true },
    { fields: ["user_id"] },
    { fields: ["group_id"] },
    { fields: ["domain_id"] },
    { fields: ["parent_agent_product_id"] },
  ],
);
