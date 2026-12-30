import { Group } from "@policysynth/agents/dbModels/ypGroup.js";
import { YpAgentProduct } from "./agentProduct.js";
import { YpAgentProductBoosterPurchase } from "./agentProductBoosterPurchase.js";
import { YpAgentProductBundle } from "./agentProductBundle.js";
import { YpAgentProductRun } from "./agentProductRun.js";
import { YpDiscount } from "./discount.js";
import { YpSubscription } from "./subscription.js";
import { YpSubscriptionPlan } from "./subscriptionPlan.js";
import { YpSubscriptionUser } from "./subscriptionUser.js";
import { YpWorkflowConversation } from "./workflowConversation.js";

export {
  YpAgentProduct,
  YpAgentProductBoosterPurchase,
  YpAgentProductBundle,
  YpAgentProductRun,
  YpDiscount,
  YpSubscription,
  YpSubscriptionPlan,
  YpSubscriptionUser,
  YpWorkflowConversation,
};

// All definitions above are evaluated before their associations are wired.
// Module caching gives HTTP handlers, jobs and commands the same registry.
YpAgentProduct.belongsTo(YpSubscriptionUser, {
  foreignKey: "user_id",
  as: "User",
});
YpAgentProduct.belongsTo(Group, {
  foreignKey: "group_id",
  as: "Group",
});
YpAgentProduct.hasMany(YpAgentProductBoosterPurchase, {
  foreignKey: "agent_product_id",
  as: "BoosterPurchases",
});
YpAgentProduct.hasMany(YpSubscription, {
  foreignKey: "agent_product_id",
  as: "Subscriptions",
});
YpAgentProduct.hasMany(YpSubscriptionPlan, {
  foreignKey: "agent_product_id",
  as: "SubscriptionPlans",
});
YpAgentProduct.belongsToMany(YpAgentProductBundle, {
  through: "agent_product_bundles_products",
  foreignKey: "agent_product_id",
  otherKey: "agent_product_bundle_id",
  as: "AgentBundles",
});
YpAgentProduct.belongsTo(YpAgentProduct, {
  as: "ParentAgentProduct",
  foreignKey: "parent_agent_product_id",
});
YpAgentProduct.hasMany(YpAgentProduct, {
  as: "ChildAgentProducts",
  foreignKey: "parent_agent_product_id",
});
YpAgentProductBoosterPurchase.belongsTo(YpSubscriptionUser, {
  foreignKey: "user_id",
  as: "User",
});
YpAgentProductBoosterPurchase.belongsTo(YpAgentProduct, {
  foreignKey: "agent_product_id",
  as: "AgentProduct",
});
YpAgentProductBoosterPurchase.belongsTo(YpSubscriptionPlan, {
  foreignKey: "subscription_plan_id",
  as: "SubscriptionPlan",
});
YpAgentProductBoosterPurchase.belongsTo(YpDiscount, {
  foreignKey: "discount_id",
  as: "Discount",
});
YpAgentProductBundle.belongsToMany(YpAgentProduct, {
  through: "agent_product_bundles_products",
  as: "AgentProducts",
  foreignKey: "agent_product_bundle_id",
  otherKey: "agent_product_id",
});
YpAgentProductRun.belongsTo(YpSubscription, {
  foreignKey: "subscription_id",
  as: "Subscription",
});
YpAgentProductRun.belongsTo(YpAgentProductRun, {
  foreignKey: "parent_agent_product_run_id",
  as: "ParentAgentProduct",
});
YpAgentProductRun.hasMany(YpAgentProductRun, {
  foreignKey: "parent_agent_product_run_id",
  as: "ChildAgentProducts",
});
YpDiscount.belongsToMany(YpSubscription, {
  through: "subscription_discounts",
  foreignKey: "discount_id",
  otherKey: "subscription_id",
  as: "Subscriptions",
});
YpDiscount.hasMany(YpAgentProductBoosterPurchase, {
  foreignKey: "discount_id",
  as: "BoosterPurchases",
});
YpSubscription.belongsTo(YpSubscriptionUser, {
  foreignKey: "user_id",
  as: "User",
});
YpSubscription.belongsTo(YpAgentProduct, {
  foreignKey: "agent_product_id",
  as: "AgentProduct",
});
YpSubscription.belongsTo(YpSubscriptionPlan, {
  foreignKey: "subscription_plan_id",
  as: "Plan",
});
YpSubscription.hasMany(YpAgentProductRun, {
  foreignKey: "subscription_id",
  as: "Runs",
});
YpSubscription.belongsToMany(YpDiscount, {
  through: "subscription_discounts",
  foreignKey: "subscription_id",
  otherKey: "discount_id",
  as: "Discounts",
});
YpSubscriptionPlan.hasMany(YpSubscription, {
  foreignKey: "subscription_plan_id",
  as: "Subscriptions",
});
YpSubscriptionPlan.hasMany(YpAgentProductBoosterPurchase, {
  foreignKey: "subscription_plan_id",
  as: "BoosterPurchases",
});
YpSubscriptionPlan.belongsTo(YpAgentProduct, {
  foreignKey: "agent_product_id",
  as: "AgentProduct",
});
YpSubscriptionUser.hasMany(YpAgentProduct, {
  foreignKey: "user_id",
  as: "AgentProducts",
});
YpSubscriptionUser.hasMany(YpAgentProductBoosterPurchase, {
  foreignKey: "user_id",
  as: "AgentProductBoosterPurchases",
});
YpSubscriptionUser.hasMany(YpSubscription, {
  foreignKey: "user_id",
  as: "Subscriptions",
});
YpWorkflowConversation.belongsTo(YpAgentProduct, {
  foreignKey: "agentProductId",
  as: "agentProduct",
});
YpWorkflowConversation.hasMany(YpAgentProductRun, {
  foreignKey: "workflowId",
  as: "agentProductRuns",
});
