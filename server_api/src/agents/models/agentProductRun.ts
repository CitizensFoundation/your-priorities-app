import type { BelongsTo, HasMany } from "../../models/associations.js";
import {
  DataTypes,
  agentKeys,
  defineAgent,
  type ProductRecord,
} from "./definition.js";
import type { YpSubscription } from "./subscription.js";

export interface AgentProductRunFields {
  subscription_id: number;
  start_time: Date;
  end_time: Date | null;
  duration: number | null;
  status: YpAgentProductRunStatus;
  input_data: Record<string, unknown> | null;
  output_data: Record<string, unknown> | null;
  error_message: string | null;
  run_type: string | null;
  metadata: Record<string, unknown> | null;
  workflow: YpAgentRunWorkflowConfiguration;
  parent_agent_product_run_id: number | null;
  workflowId: number | null;
}
export interface YpAgentProductRun
  extends
    ProductRecord<AgentProductRunFields, "start_time" | "status">,
    BelongsTo<"Subscription", YpSubscription, "named">,
    BelongsTo<"ParentAgentProduct", YpAgentProductRun, "named">,
    HasMany<
      "ChildAgentProducts",
      "ChildAgentProduct",
      YpAgentProductRun,
      "named"
    > {}

export const YpAgentProductRun = defineAgent<YpAgentProductRun>(
  "YpAgentProductRun",
  "agent_product_runs",
  {
    ...agentKeys,
    subscription_id: { type: DataTypes.INTEGER, allowNull: false },
    workflow: { type: DataTypes.JSONB, allowNull: false },
    start_time: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
    end_time: { type: DataTypes.DATE, allowNull: true },
    duration: { type: DataTypes.INTEGER, allowNull: true },
    parent_agent_product_run_id: { type: DataTypes.INTEGER, allowNull: true },
    status: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: "ready",
    },
    input_data: { type: DataTypes.JSONB, allowNull: true, defaultValue: {} },
    output_data: { type: DataTypes.JSONB, allowNull: true, defaultValue: {} },
    error_message: { type: DataTypes.TEXT, allowNull: true },
    run_type: { type: DataTypes.STRING(50), allowNull: true },
    metadata: { type: DataTypes.JSONB, allowNull: true, defaultValue: {} },

    workflowId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: "workflowId",
    },
  },
  [
    { fields: ["uuid"], unique: true },
    { fields: ["subscription_id"] },
    { fields: ["status"] },
  ],
);
