import type { HasMany } from "../../models/associations.js";
import {
  DataTypes,
  rowKeys,
  defineAgent,
  type AgentRecord,
} from "./definition.js";
import type { YpAgentProduct } from "./agentProduct.js";
import type { YpAgentProductBoosterPurchase } from "./agentProductBoosterPurchase.js";
import type { YpSubscription } from "./subscription.js";

export interface SubscriptionUserFields {
  name: string;
}
export interface YpSubscriptionUser
  extends
    AgentRecord<SubscriptionUserFields>,
    HasMany<"AgentProducts", "AgentProduct", YpAgentProduct, "named">,
    HasMany<
      "AgentProductBoosterPurchases",
      "AgentProductBoosterPurchase",
      YpAgentProductBoosterPurchase,
      "named"
    >,
    HasMany<"Subscriptions", "Subscription", YpSubscription, "named"> {}

export const YpSubscriptionUser = defineAgent<YpSubscriptionUser>(
  "YpSubscriptionUser",
  "users",
  {
    ...rowKeys,
    name: { type: DataTypes.STRING, allowNull: false },
  },
);
