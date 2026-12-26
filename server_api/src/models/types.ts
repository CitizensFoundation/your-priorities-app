import type {
  DataTypes,
  ModelAttributes,
  ModelOptions,
  ModelStatic,
  Sequelize,
} from "sequelize";
import type { Attributes } from "./attributes.js";
import type { Instances } from "./instances.js";
import type { StaticMethods } from "./methods.js";

export type ColumnTypes = typeof DataTypes;
export type ModelName = keyof Instances;
export type Table<K extends ModelName> = ModelStatic<Instances[K]> & {
  prototype: Instances[K];
  associate?(models: ModelRegistry): void;
} & (K extends keyof StaticMethods ? StaticMethods[K] : {});

export type ModelRegistry = { [K in ModelName]: Table<K> };

// Factories define only the explicit columns. Sequelize adds timestamps, ids,
// and association keys when the rest of the registry has been constructed.
export type BackendSequelize = Omit<Sequelize, "models" | "define"> & {
  models: ModelRegistry;
  define<K extends ModelName>(
    name: K,
    columns: ModelAttributes<Instances[K], Partial<Attributes[K]>>,
    options?: ModelOptions<Instances[K]>,
  ): Table<K>;
};

export type Database = ModelRegistry & {
  initialization?: Promise<void>;
  sequelize: Sequelize;
  Sequelize: typeof Sequelize;
};
