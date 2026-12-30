import {
  DataTypes as Types,
  type Model,
  type ModelStatic,
  type Optional,
  type Attributes,
  type ModelAttributeColumnOptions,
  type CreationAttributes,
} from "sequelize";

// Sequelize declares all datatype keys as string. Preserve the actual keys
// (also on calls like STRING(64)) to check column types in definition files.
export type ColumnTypes = {
  STRING(length?: number): ReturnType<typeof Types.STRING> & { key: "STRING" };
  DECIMAL(
    precision?: number,
    scale?: number,
  ): ReturnType<typeof Types.DECIMAL> & { key: "DECIMAL" };
  ENUM<T extends string>(
    ...values: T[]
  ): import("sequelize").EnumDataType<T> & { key: "ENUM" };
} & { [K in keyof typeof Types]: (typeof Types)[K] & { readonly key: K } };
export const DataTypes = Types as ColumnTypes;

type Kind<T> = [T] extends [Date]
  ? "DATE"
  : [T] extends [boolean]
    ? "BOOLEAN"
    : [T] extends [number]
      ? "INTEGER" | "FLOAT"
      : [T] extends [string]
        ? "STRING" | "TEXT" | "ENUM" | "UUID"
        : [T] extends [string | number]
          ? "BIGINT" | "DECIMAL"
          : "JSONB";
type DataType<T> = { key: Kind<NonNullable<T>> };
type Default<T> =
  | T
  | (T extends Date
      ? typeof DataTypes.NOW
      : T extends string
        ? typeof DataTypes.UUIDV4
        : never);

type Definition<
  M extends Model,
  K extends keyof Attributes<M>,
  T = Attributes<M>[K],
> = null extends T
  ? | DataType<T>
    | { type: DataType<T>; allowNull?: true; defaultValue?: Default<T> }
  : { type: DataType<T> } & (
      | { primaryKey: true; autoIncrement?: true }
      | ({ allowNull: false } & ({} extends Pick<
          CreationAttributes<M>,
          K & keyof CreationAttributes<M>
        >
          ? { defaultValue: Default<T> }
          : { defaultValue?: never }))
    );

export type Columns<M extends Model> = {
  [K in keyof Attributes<M>]: Definition<M, K> &
    (ModelAttributeColumnOptions<M> | ColumnTypes[keyof ColumnTypes]);
};
// Model.init treats ForeignKey columns as optional because Sequelize adds them
// when associations are registered. All other ids must be defined explicitly.
type InitColumns<M extends Model> = Parameters<
  typeof Model.init<ModelStatic<M>, M>
>[0];
type Generated<M extends Model> = {
  [K in keyof Attributes<M>]: K extends
    "id" | "createdAt" | "updatedAt" | "created_at" | "updated_at"
    ? K
    : {} extends Pick<InitColumns<M>, K & keyof InitColumns<M>>
      ? K
      : never;
}[keyof Attributes<M>];
export type FactoryColumns<M extends Model> = Optional<
  Columns<M>,
  Generated<M>
>;
