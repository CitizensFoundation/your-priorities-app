import type { BelongsToMany } from "../../models/associations.js";
import {
  DataTypes,
  agentKeys,
  defineAgent,
  type ProductRecord,
} from "./definition.js";
import type { YpAgentProduct } from "./agentProduct.js";

export interface AgentProductBundleFields {
  name: string;
  description: string | null;
  configuration: YpAgentProductBundleConfiguration | null;
}
export interface YpAgentProductBundle
  extends
    ProductRecord<AgentProductBundleFields>,
    BelongsToMany<"AgentProducts", "AgentProduct", YpAgentProduct> {}

export const YpAgentProductBundle = defineAgent<YpAgentProductBundle>(
  "YpAgentProductBundle",
  "agent_product_bundles",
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
    configuration: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
  },
  [{ fields: ["uuid"], unique: true }, { fields: ["name"] }],
);
