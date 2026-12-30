import type * as SQL from "sequelize";
import type { Relation } from "./associations.js";
import type {
  Column,
  Expression,
  ModelRef,
  Order,
  Selected,
  Selection,
} from "./queries.js";

type Properties<M> = Exclude<keyof M & string, keyof SQL.Model>;
type ElementOf<T> = T extends readonly (infer V)[] ? V : T;

// Only relation properties qualify. Sequelize accessors and JSON columns
// are not legal aliases for joins.
export type Alias<M extends SQL.Model> = {
  [K in Properties<M>]: `get${Capitalize<K>}` extends keyof M
    ? NonNullable<M[K]> extends SQL.Model | SQL.Model[]
      ? K
      : never
    : never;
}[Properties<M>];
type Target<M, K extends keyof M> = Extract<
  ElementOf<NonNullable<M[K]>>,
  SQL.Model
>;
// The foreign key lives on the source of belongsTo and on the target of
// hasMany. Join-table keys belong to the separate through table.
type Naming<M extends SQL.Model, K extends Alias<M>> =
  Relation<M, K> extends { mode: "named" } ? { as: K } : { as?: never };
type RelationOptions = {
  belongsTo: SQL.BelongsToOptions;
  hasMany: SQL.HasManyOptions;
  belongsToMany: SQL.BelongsToManyOptions;
};
type RelationKey<
  M extends SQL.Model,
  K extends Alias<M>,
  Kind extends keyof RelationOptions,
> = Kind extends "belongsTo"
  ? Column<M>
  : Kind extends "hasMany"
    ? Column<Target<M, K>>
    : string;
type Registration<
  M extends SQL.Model,
  K extends Alias<M>,
  Kind extends keyof RelationOptions,
> = Naming<M, K> &
  Omit<RelationOptions[Kind], "as" | "foreignKey"> & {
    foreignKey?: RelationKey<M, K, Kind>;
  };

export type RelationArgs<
  M extends SQL.Model,
  Kind extends keyof RelationOptions,
> = {
  [K in Alias<M>]: Relation<M, K> extends { kind: Kind }
    ? | [target: ModelRef<Target<M, K>>, options: Registration<M, K, Kind>]
      | ({} extends Registration<M, K, Kind>
          ? [target: ModelRef<Target<M, K>>]
          : never)
    : never;
}[Alias<M>];

export type Associations<M extends SQL.Model> = {
  [K in Alias<M>]: SQL.Association<M, Target<M, K>>;
};

type JoinOptions = Omit<
  SQL.IncludeOptions,
  "as" | "model" | "association" | "attributes" | "where" | "order" | "include"
>;

type Join<
  M extends SQL.Model,
  K extends Alias<M>,
  T extends SQL.Model,
> = JoinOptions & {
  attributes?: Selection<T>;
  where?: SQL.WhereOptions<SQL.Attributes<T>>;
  include?: readonly Include<T>[];
  order?: Order<T>;
} & (
    | ({ model: ModelRef<T>; association?: never } & (Relation<M, K> extends {
        mode: "named";
      }
        ? { as: K }
        : { as?: K }))
    | { association: K; model?: never; as?: never }
  );

export type Include<M extends SQL.Model> = {
  [K in Alias<M>]:
    | (Relation<M, K> extends { mode: "default" }
        ? ModelRef<Target<M, K>>
        : never)
    | Join<M, K, Target<M, K>>;
}[Alias<M>];

// Match each explicit include to its association. A named join must never
// change another alias that happens to point to the same target model.
type Match<M, J, K extends string, T extends SQL.Model> = J extends
  { as: infer A } | { association: infer A }
  ? K extends A
    ? J
    : never
  : Relation<M, K> extends { mode: "default" }
    ? J extends { model: ModelRef<T> } | ModelRef<T>
      ? J
      : never
    : never;
type Related<T extends SQL.Model, J> = Selected<
  T,
  J extends { attributes: infer A } ? A : undefined,
  J extends { include: infer I } ? I : undefined
>;
type RelationValue<V, T> =
  NonNullable<V> extends readonly unknown[] ? T[] : T | null;

export type Loaded<M extends SQL.Model, I> = I extends readonly (infer J)[]
  ? {
      [
        K in Alias<M> as Match<M, J, K, Target<M, K>> extends never ? never : K
      ]?: RelationValue<
        M[K],
        Related<Target<M, K>, Match<M, J, K, Target<M, K>>>
      >;
    }
  : {};

// Follow joined sort paths to the table that owns the final column.
type SortTarget<M extends SQL.Model, J> =
  J extends SQL.Association<M, infer T>
    ? T
    : J extends Include<M>
      ? J extends ModelRef<infer T> | { model: ModelRef<infer T> }
        ? T
        : never
      : never;
type SortPath<M extends SQL.Model, P> = P extends readonly [
  infer Step,
  ...infer Tail,
]
  ? number extends Tail["length"]
    ? P
    : Tail extends [unknown]
      ? [Step] extends [Column<M> | Expression]
        ? P
        : never
      : [SortTarget<M, Step>] extends [never]
        ? never
        : SortPath<SortTarget<M, Step>, Tail> extends never
          ? never
          : P
  : P;
type CheckedOrder<M extends SQL.Model, O> = O extends readonly unknown[]
  ? { [N in keyof O]: SortPath<M, O[N]> }
  : O;

// Generic finders otherwise accept stale keys in variables and in logical
// operators. Only identifiers also accept URL parameters encoded as strings.
type Identifier = "id" | `${string}_id` | `${string}Id`;
type Logical = typeof SQL.Op.and | typeof SQL.Op.or | typeof SQL.Op.not;
type Comparison =
  | Logical
  | typeof SQL.Op.eq
  | typeof SQL.Op.ne
  | typeof SQL.Op.is
  | typeof SQL.Op.in
  | typeof SQL.Op.notIn
  | typeof SQL.Op.lt
  | typeof SQL.Op.lte
  | typeof SQL.Op.gt
  | typeof SQL.Op.gte
  | typeof SQL.Op.between
  | typeof SQL.Op.notBetween;
type Scalar = string | boolean | number | null | undefined;
type Operand<T, V> = [V] extends [Scalar]
  ? T | null | undefined
  : [V] extends [readonly Scalar[]]
    ? readonly (T | null)[]
    : V;
type Condition<K, T, V, Value = T | (K extends Identifier ? string : never)> = [
  keyof V & Comparison,
] extends [never]
  ? Operand<Value, V>
  : { [P in keyof V & Comparison]?: Operand<Value, V[P]> };
// A pretyped WhereOptions already covers the full recursive Sequelize union.
// Revisit only concrete filters so the compiler never expands that union again.
type Filter<M extends SQL.Model, W> =
  SQL.WhereAttributeHash<SQL.Attributes<M>> extends W
    ? W
    : string extends keyof W
      ? W
      : W extends
            | SQL.Utils.Literal
            | SQL.Utils.Where
            | SQL.Utils.Fn
            | SQL.Utils.Col
            | SQL.Utils.Json
        ? W
        : W extends readonly unknown[]
          ? { [I in keyof W]: Filter<M, W[I]> }
          : {
              [K in keyof W]?: K extends keyof SQL.Attributes<M>
                ? Condition<K, SQL.Attributes<M>[K], W[K]>
                : K extends Logical
                  ? Filter<M, W[K]>
                  : K extends keyof SQL.WhereAttributeHash<SQL.Attributes<M>>
                    ? W[K]
                    : never;
            };
type JoinKeys<J> = Record<Exclude<keyof J, keyof SQL.IncludeOptions>, never>;
type CheckJoin<M extends SQL.Model, J> = J extends { model: ModelRef<infer T> }
  ? J & JoinKeys<J> & CheckTarget<T, J>
  : J extends { association: infer K extends Alias<M> }
    ? J & JoinKeys<J> & CheckTarget<Target<M, K>, J>
    : J;
export type CheckTarget<T extends SQL.Model, J> = (J extends { order: infer O }
  ? { order: CheckedOrder<T, O> }
  : unknown) &
  (J extends { where: infer W } ? { where: Filter<T, W> } : unknown) &
  (J extends { include: infer Nested extends readonly unknown[] }
    ? { include: { [N in keyof Nested]: CheckJoin<T, Nested[N]> } }
    : unknown);
