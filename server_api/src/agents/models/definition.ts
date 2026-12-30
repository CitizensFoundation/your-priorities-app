import type { Model, ModelOptions } from "sequelize";
import { DataTypes, type Columns } from "../../models/schema.js";
import { sequelize } from "@policysynth/agents/dbModels/sequelize.js";
import { defineTable, type Row } from "../../models/queries.js";
import type { Timestamps } from "../../models/attributes.js";

export { DataTypes };

export type AgentRecord<F extends object, D extends keyof F = never> = Row<
  F & Timestamps,
  D | keyof Timestamps
>;
export type ProductRecord<
  F extends object,
  D extends keyof F = never,
> = AgentRecord<F & { uuid: string }, D | "uuid">;

export const rowKeys = {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true as const,
    primaryKey: true as const,
  },
  created_at: {
    type: DataTypes.DATE,
    allowNull: false as const,
    defaultValue: DataTypes.NOW,
  },
  updated_at: {
    type: DataTypes.DATE,
    allowNull: false as const,
    defaultValue: DataTypes.NOW,
  },
};
export const agentKeys = {
  ...rowKeys,
  uuid: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    allowNull: false as const,
  },
};

export function defineAgent<M extends Model>(
  name: string,
  tableName: string,
  columns: Columns<M>,
  indexes?: ModelOptions<M>["indexes"],
) {
  return defineTable<M>(sequelize, name, columns, {
    tableName,
    indexes,
    underscored: true,
    createdAt: "created_at",
    updatedAt: "updated_at",
  });
}
