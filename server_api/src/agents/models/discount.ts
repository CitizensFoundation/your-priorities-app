import type { BelongsToMany, HasMany } from "../../models/associations.js";
import {
  DataTypes,
  agentKeys,
  defineAgent,
  type ProductRecord,
} from "./definition.js";
import type { YpAgentProductBoosterPurchase } from "./agentProductBoosterPurchase.js";
import type { YpSubscription } from "./subscription.js";

export interface DiscountFields {
  code: string;
  description: string | null;
  discount_type: "percentage" | "fixed";
  discount_value: string | number;
  max_uses: number | null;
  uses: number;
  start_date: Date | null;
  end_date: Date | null;
  applicable_to: "agent_product" | "booster" | "subscription" | "both";
}
export interface YpDiscount
  extends
    ProductRecord<DiscountFields, "uses">,
    BelongsToMany<"Subscriptions", "Subscription", YpSubscription>,
    HasMany<
      "BoosterPurchases",
      "BoosterPurchase",
      YpAgentProductBoosterPurchase,
      "named"
    > {}

export const YpDiscount = defineAgent<YpDiscount>(
  "YpDiscount",
  "discounts",
  {
    ...agentKeys,
    code: {
      type: DataTypes.STRING(50),
      allowNull: false,
      unique: true,
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    discount_type: {
      type: DataTypes.ENUM("percentage", "fixed"),
      allowNull: false,
    },
    discount_value: {
      type: DataTypes.DECIMAL(10, 2),
      allowNull: false,
    },
    max_uses: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    uses: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    start_date: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    end_date: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    applicable_to: {
      type: DataTypes.ENUM("agent_product", "booster", "subscription", "both"),
      allowNull: false,
    },
  },
  [
    { fields: ["uuid"], unique: true },
    { fields: ["code"], unique: true },
  ],
);
