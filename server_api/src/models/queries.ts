import type * as SQL from "sequelize";
import type { Columns } from "./schema.js";
import type {
  Include,
  Loaded,
  CheckTarget,
  RelationArgs,
  Associations,
  Alias,
} from "./joins.js";

export type ModelRef<M extends SQL.Model = SQL.Model> = {
  readonly prototype: M;
};
type Fields<M extends SQL.Model> = SQL.Attributes<M>;
export type Column<M extends SQL.Model> = keyof Fields<M> & string;
export type Expression = Exclude<SQL.ProjectionAlias[0], string>;
type Attribute<M extends SQL.Model> =
  Column<M> | readonly [Column<M> | Expression, string];
export type Selection<M extends SQL.Model> =
  | readonly Attribute<M>[]
  | { exclude: readonly Column<M>[]; include?: readonly Attribute<M>[] }
  | { include: readonly Attribute<M>[]; exclude?: readonly Column<M>[] };

type SortRelation =
  SQL.Association | ModelRef | { model: ModelRef; as: string };
type Direction = "ASC" | "DESC" | "asc" | "desc";
export type OrderItem<M extends SQL.Model> =
  | Column<M>
  | Expression
  | readonly [Column<M> | Expression, Direction]
  | readonly [SortRelation, ...SortRelation[], string, Direction];
export type Order<M extends SQL.Model> = Expression | readonly OrderItem<M>[];

type GroupColumn<M extends SQL.Model> = Column<M> | `${string}.${Column<M>}`;
type GroupBy<M extends SQL.Model> =
  GroupColumn<M> | readonly (GroupColumn<M> | Expression)[];
type Options<M extends SQL.Model> = Omit<
  SQL.FindOptions<Fields<M>>,
  "attributes" | "lock" | "order" | "include" | "group" | "rejectOnEmpty"
> & {
  order?: Order<M>;
  include?: readonly Include<M>[];
  attributes?: Selection<M>;
  group?: GroupBy<M>;
  rejectOnEmpty?: boolean;
  lock?: SQL.FindOptions["lock"] | { level: SQL.LOCK; of: ModelRef };
};

type AllOptions<M extends SQL.Model> = Options<M> & {
  joinTableAttributes?: SQL.FindAttributeOptions;
};
type KeyOptions<M extends SQL.Model> = Omit<Options<M>, "where">;
type PageOptions<M extends SQL.Model> = Omit<Options<M>, "group"> & {
  distinct?: boolean;
  col?: GroupColumn<M>;
};
type Count<M extends SQL.Model> = Omit<
  SQL.CountOptions<Fields<M>>,
  "attributes" | "include" | "group" | "col"
> & {
  attributes?: Selection<M>;
  include?: readonly Include<M>[];
  col?: GroupColumn<M>;
  group?: GroupBy<M>;
};

type NumericField<M extends SQL.Model> = {
  [K in Column<M>]: number extends Fields<M>[K] ? K : never;
}[Column<M>];
type Counters<M extends SQL.Model> =
  NumericField<M> | readonly NumericField<M>[];
type Visible<M extends SQL.Model, S> = S extends readonly unknown[]
  ? Extract<S[number], Column<M>>
  : S extends { exclude: readonly (infer K)[] }
    ? Exclude<Column<M>, K>
    : Column<M>;

// SQL expressions have no declared result type. A renamed column, however,
// keeps the source column type under its new key in raw rows and getters.
type Aliases<M extends SQL.Model, A> = {
  [
    P in Extract<A, readonly [unknown, string]> as string extends P[1]
      ? never
      : P[1]
  ]: P[0] extends Column<M> ? Fields<M>[P[0]] : unknown;
};
export type SelectedFields<M extends SQL.Model, S> = Pick<
  Fields<M>,
  Visible<M, S>
> &
  (S extends readonly (infer A)[] | { include: readonly (infer A)[] }
    ? Aliases<M, A>
    : {});
type GetOptions = { plain?: boolean; clone?: boolean };
// Only included models are converted recursively. A Date column, for example,
// is still a Date in the plain record returned by Sequelize.
type Plain<V> = V extends readonly (infer R)[]
  ? Plain<R>[]
  : V extends { toJSON(): infer P }
    ? P
    : V;
type PlainJoins<J> = { [K in keyof J]: Plain<J[K]> };
export interface ReadFields<
  M extends SQL.Model,
  F extends object,
  J extends object = {},
> extends Writes<M> {
  dataValues: F & J;
  reload(options?: SQL.Transactionable & SQL.Logging): Promise<this>;
  increment(
    fields: Counters<M>,
    options?: SQL.IncrementDecrementOptionsWithBy<Fields<M>>,
  ): Promise<this>;
  increment<V>(
    amounts: Partial<Record<NumericField<M>, number>> &
      KnownKeys<V, NumericField<M>>,
    options?: SQL.IncrementDecrementOptions<Fields<M>>,
  ): Promise<this>;
  decrement: this["increment"];

  get(options: GetOptions & { plain: true }): F & PlainJoins<J>;
  get(options?: GetOptions): F & J;
  get<K extends keyof F>(key: K, options?: GetOptions): F[K];
  get<K extends keyof J>(
    key: K,
    options: GetOptions & { plain: true },
  ): PlainJoins<J>[K];
  get<K extends keyof J>(key: K, options?: GetOptions): J[K];
  getDataValue<K extends keyof F>(key: K): F[K];
  previous<K extends keyof F>(key: K): F[K] | undefined;
  previous(): Partial<F>;
  toJSON(): F & PlainJoins<J>;
}
interface Writes<M extends SQL.Model> {
  set<K extends Column<M>>(
    key: K,
    value: Fields<M>[K],
    options?: SQL.SetOptions,
  ): this;
  set<V extends Partial<Fields<M>>>(
    values: Write<M, V>,
    options?: SQL.SetOptions,
  ): this;
  setAttributes: this["set"];
  save(options?: SQL.SaveOptions<Fields<M>>): Promise<this>;
  update<K extends Column<M>>(
    key: K,
    value: Fields<M>[K] | Expression,
    options?: SQL.InstanceUpdateOptions<Fields<M>>,
  ): Promise<this>;
  update<V extends Parameters<M["update"]>[0]>(
    values: Write<M, V>,
    options?: SQL.InstanceUpdateOptions<Fields<M>>,
  ): Promise<this>;
}
// Helpers that save a partial result must not require every column on the model.
export type Editable<M extends SQL.Model, Keys extends keyof M = never> = Pick<
  M,
  Keys
> &
  Writes<M>;
// Keep instance methods while removing unloaded columns and relations. Methods
// that return this must preserve that projection through chained operations.
export type Projected<M extends SQL.Model, S, J extends object = {}> = Omit<
  M,
  Alias<M> | Exclude<Column<M>, Visible<M, S>> | keyof ReadFields<M, {}>
> &
  ReadFields<M, SelectedFields<M, S>, J> &
  J;

export type Selected<
  M extends SQL.Model,
  S,
  I = undefined,
> = I extends undefined ? Projected<M, S> : Projected<M, S, Loaded<M, I>>;

type Project<M extends SQL.Model, S, R, I = undefined> = R extends true
  ? SelectedFields<M, S>
  : Selected<M, S, I>;
type Opt<O, K> = K extends keyof O ? O[K] : undefined;
type Result<M extends SQL.Model, O> = Project<
  M,
  Opt<O, "attributes">,
  Opt<O, "raw">,
  Opt<O, "include">
>;
type Found<M extends SQL.Model, O> =
  Result<M, O> | (O extends { rejectOnEmpty: true } ? never : null);
// Also reject unknown keys in previously constructed objects and spreads.
export type KnownKeys<V, Allowed extends PropertyKey> = V &
  Record<Exclude<keyof V, Allowed>, never>;
type Checked<M extends SQL.Model, O, Allowed> = KnownKeys<O, keyof Allowed> &
  CheckTarget<M, O>;
type Write<M extends SQL.Model, V> = KnownKeys<V, keyof Fields<M>>;

type Filtered<M extends SQL.Model, W> = { where: W } & CheckTarget<
  M,
  { where: W }
>;
type FindOrCreate<
  M extends SQL.Model,
  V extends SQL.CreationAttributes<M>,
> = Omit<
  SQL.FindOrCreateOptions<Fields<M>>,
  "attributes" | "include" | "defaults" | "raw"
> &
  (
    | { defaults: Write<M, V> }
    | { where: SQL.CreationAttributes<M>; defaults?: never }
  );
type Update<M extends SQL.Model> = Omit<
  SQL.UpdateOptions<Fields<M>>,
  "returning"
> & { returning?: boolean | readonly Column<M>[] };
type UpdateResult<M extends SQL.Model, O> = O extends { returning: infer S }
  ? S extends false
    ? [number]
    : [number, Projected<M, S>[]]
  : [number];

type Hooks<M extends SQL.Model> = Required<
  NonNullable<SQL.ModelOptions<M>["hooks"]>
>;
// Public model operations used by the backend. Preserve literal query options
// for result inference without inheriting Sequelize’s permissive overloads.
export interface Queries<M extends SQL.Model> {
  new <V extends SQL.CreationAttributes<M>>(values: Write<M, V>): M;
  readonly prototype: M;
  unscoped(): this;
  addHook<K extends keyof Hooks<M>>(
    type: K,
    ...args: [callback: Hooks<M>[K]] | [name: string, callback: Hooks<M>[K]]
  ): this;
  removeHook(type: keyof Hooks<M>, name: string): this;
  belongsTo(...args: RelationArgs<M, "belongsTo">): void;
  belongsToMany(...args: RelationArgs<M, "belongsToMany">): void;
  hasMany(...args: RelationArgs<M, "hasMany">): void;
  truncate: OmitThisParameter<typeof SQL.Model.truncate<M>>;
  count<const O extends Count<M> = {}>(
    options?: Checked<M, O, Count<M>>,
  ): Promise<
    O extends { group: unknown } ? SQL.GroupedCountResultItem[] : number
  >;
  sum<const O extends SQL.AggregateOptions<unknown, Fields<M>> = {}>(
    field: NumericField<M>,
    options?: O & CheckTarget<M, O>,
  ): Promise<number | null>;
  findOrCreate<V extends SQL.CreationAttributes<M>, W>(
    options: FindOrCreate<M, V> & Filtered<M, W>,
  ): Promise<[Projected<M, undefined>, boolean]>;
  upsert<V extends SQL.CreationAttributes<M>>(
    values: Write<M, V>,
    options?: SQL.UpsertOptions<Fields<M>>,
  ): Promise<[Projected<M, undefined>, boolean | null]>;
  destroy<const O extends SQL.DestroyOptions<Fields<M>>>(
    options: Checked<M, O, SQL.DestroyOptions<Fields<M>>>,
  ): Promise<number>;
  bulkCreate<const V extends readonly SQL.CreationAttributes<M>[]>(
    records: { [N in keyof V]: Write<M, V[N]> },
    options?: SQL.BulkCreateOptions<Fields<M>>,
  ): Promise<Projected<M, undefined>[]>;
  increment<const O extends SQL.IncrementDecrementOptionsWithBy<Fields<M>>>(
    fields: Counters<M>,
    options: Checked<M, O, SQL.IncrementDecrementOptionsWithBy<Fields<M>>>,
  ): Promise<[M[], number?]>;
  update<
    V extends Parameters<typeof SQL.Model.update<M>>[0],
    const O extends Update<M>,
  >(
    values: Write<M, V>,
    options: Checked<M, O, Update<M>>,
  ): Promise<UpdateResult<M, O>>;
  findAll<const O extends AllOptions<M> = {}>(
    options?: Checked<M, O, AllOptions<M>>,
  ): Promise<Result<M, O>[]>;
  findOne<const O extends Options<M> = {}>(
    options?: Checked<M, O, Options<M>>,
  ): Promise<Found<M, O>>;
  // A missing key returns null before Sequelize evaluates rejectOnEmpty.
  findByPk<
    K extends SQL.Identifier | null | undefined,
    const O extends KeyOptions<M> = {},
  >(
    id: K,
    options?: Checked<M, O, KeyOptions<M>>,
  ): Promise<K extends null | undefined ? null : Found<M, O>>;
  findAndCountAll<const O extends PageOptions<M> = {}>(
    options?: Checked<M, O, PageOptions<M>>,
  ): Promise<{ rows: Result<M, O>[]; count: number }>;
  build<V extends SQL.CreationAttributes<M>>(
    values: Write<M, V>,
    options?: SQL.BuildOptions,
  ): Projected<M, undefined>;
  create<V extends SQL.CreationAttributes<M>>(
    values: Write<M, V>,
    options?: SQL.CreateOptions<Fields<M>>,
  ): Promise<Projected<M, undefined>>;
}

export type CheckedModel<M extends SQL.Model> = Pick<
  typeof SQL.Model,
  "tableName" | "sequelize" | "getTableName" | "options" | "sync"
> &
  Queries<M> & {
    readonly associations: Associations<M>;
    readonly rawAttributes: Record<
      Column<M>,
      SQL.ModelAttributeColumnOptions<M>
    >;
  };

// The runtime constructor is Sequelize’s own model. Only the compile-time
// signatures for column names, association aliases and projections change.
export function defineTable<M extends SQL.Model>(
  connection: SQL.Sequelize,
  name: string,
  attributes: Columns<M>,
  options: SQL.ModelOptions<M>,
): CheckedModel<M> {
  return connection.define<M>(
    name,
    attributes,
    options,
  ) as unknown as CheckedModel<M>;
}

export type Row<A extends object, Defaults extends keyof A = never> = SQL.Model<
  A,
  SQL.Optional<A, Defaults>
> &
  A;
