import type { ModelOptions, Sequelize } from "sequelize";
import type { ScopeName } from "./scopes.js";
import type { projections } from "./projections.js";
import type { CheckedModel, Column, KnownKeys, Row } from "./queries.js";
import type { FactoryColumns } from "./schema.js";
import type { Instances } from "./instances.js";
import type { StaticMethods } from "./methods.js";

export type { ColumnTypes } from "./schema.js";
export type ModelName = keyof Instances;
export type Table<K extends ModelName> = CheckedModel<Instances[K]> & {
  scope(name: ScopeName<K>): Table<K>;
  associate?(models: ModelRegistry): void;
} & (K extends keyof StaticMethods ? StaticMethods[K] : {}) &
  (K extends keyof typeof projections ? (typeof projections)[K] : {});

export type ModelRegistry = { [K in ModelName]: Table<K> };

export type Memberships = {
  [K in "Group" | "Community" | "Domain" as `${K}User`]: Row<
    Record<`${K}Id` | "UserId", number> & {
      created_at: Date;
      updated_at: Date;
    },
    "created_at" | "updated_at"
  >;
};

// Factories define only the explicit columns. Sequelize adds timestamps, ids,
// and association keys when the rest of the registry has been constructed.
export type BackendSequelize = Omit<
  Sequelize,
  "models" | "define" | "model"
> & {
  model<K extends keyof Memberships>(name: K): CheckedModel<Memberships[K]>;
  models: ModelRegistry;
  define<K extends ModelName, C extends FactoryColumns<Instances[NoInfer<K>]>>(
    name: K,
    columns: KnownKeys<C, Column<Instances[NoInfer<K>]>>,
    options?: ModelOptions<Instances[K]>,
  ): Table<K>;
};

export type Database = ModelRegistry & {
  initialization?: Promise<void>;
  sequelize: Sequelize;
  Sequelize: typeof Sequelize;
};
