import type { BelongsTo, HasMany } from "../../models/associations.js";
import {
  DataTypes,
  rowKeys,
  defineAgent,
  type AgentRecord,
} from "./definition.js";
import type { YpAgentProduct } from "./agentProduct.js";
import type { YpAgentProductRun } from "./agentProductRun.js";

export interface WorkflowConversationFields {
  agentProductId: number | null;
  userId: number;
  configuration: Partial<YpWorkflowConversationConfiguration> &
    Record<string, unknown>;
}
export interface YpWorkflowConversation
  extends
    AgentRecord<WorkflowConversationFields, "configuration">,
    BelongsTo<"agentProduct", YpAgentProduct, "named">,
    HasMany<
      "agentProductRuns",
      "agentProductRun",
      YpAgentProductRun,
      "named"
    > {}

export const YpWorkflowConversation = defineAgent<YpWorkflowConversation>(
  "YpWorkflowConversation",
  "workflow_conversations",
  {
    ...rowKeys,
    agentProductId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      field: "agent_product_id",
    },
    userId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      field: "user_id",
    },
    configuration: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: {},
    },
  },
);
