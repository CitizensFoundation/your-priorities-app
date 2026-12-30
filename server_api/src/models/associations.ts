import type * as SQL from "sequelize";
import type { Queries } from "./queries.js";

// Preserve the definition on the generated getter at compile time. This lets
// registration and includes distinguish named associations to the same table.
declare const relation: unique symbol;
type Mode = "named" | "default";
type Getter<
  T extends SQL.Model,
  Kind extends "belongsTo" | "hasMany" | "belongsToMany",
  As extends Mode,
> = Queries<T>[Kind extends "belongsTo" ? "findOne" : "findAll"] & {
  readonly [relation]?: { kind: Kind; mode: As };
};

export type Relation<
  M,
  K extends string,
> = `get${Capitalize<K>}` extends infer G extends keyof M
  ? M[G] extends { readonly [relation]?: infer D }
    ? D
    : never
  : never;

// Sequelize generates these accessors from the singular and plural aliases.
// Related records are present only when explicitly included in a query.
export type BelongsTo<
  Alias extends string,
  T extends SQL.Model,
  As extends Mode = "default",
> = {
  [K in Alias]?: T | null;
} & { [K in `get${Capitalize<Alias>}`]: Getter<T, "belongsTo", As> } & {
  [K in `set${Capitalize<Alias>}`]: SQL.BelongsToSetAssociationMixin<T, number>;
} & {
  [K in `create${Capitalize<Alias>}`]: Queries<T>["create"];
};

export type HasMany<
  Plural extends string,
  Singular extends string,
  T extends SQL.Model,
  As extends Mode = "default",
> = { [K in Plural]?: T[] } & {
  [K in `get${Capitalize<Plural>}`]: Getter<T, "hasMany", As>;
} & {
  [K in `set${Capitalize<Plural>}`]: SQL.HasManySetAssociationsMixin<T, number>;
} & {
  [K in `add${Capitalize<Plural>}`]: SQL.HasManyAddAssociationsMixin<T, number>;
} & {
  [K in `add${Capitalize<Singular>}`]: SQL.HasManyAddAssociationMixin<
    T,
    number
  >;
} & {
  [K in `create${Capitalize<Singular>}`]: Queries<T>["create"];
} & {
  [K in `remove${Capitalize<Plural>}`]: SQL.HasManyRemoveAssociationsMixin<
    T,
    number
  >;
} & {
  [K in `remove${Capitalize<Singular>}`]: SQL.HasManyRemoveAssociationMixin<
    T,
    number
  >;
} & {
  [K in `has${Capitalize<Plural>}`]: SQL.HasManyHasAssociationsMixin<T, number>;
} & {
  [K in `has${Capitalize<Singular>}`]: SQL.HasManyHasAssociationMixin<
    T,
    number
  >;
} & { [K in `count${Capitalize<Plural>}`]: SQL.HasManyCountAssociationsMixin };

export type BelongsToMany<
  Plural extends string,
  Singular extends string,
  T extends SQL.Model,
  As extends Mode = "named",
> = { [K in Plural]?: T[] } & {
  [K in `get${Capitalize<Plural>}`]: Getter<T, "belongsToMany", As>;
} & {
  [K in `set${Capitalize<Plural>}`]: SQL.BelongsToManySetAssociationsMixin<
    T,
    number
  >;
} & {
  [K in `add${Capitalize<Plural>}`]: SQL.BelongsToManyAddAssociationsMixin<
    T,
    number
  >;
} & {
  [K in `add${Capitalize<Singular>}`]: SQL.BelongsToManyAddAssociationMixin<
    T,
    number
  >;
} & {
  [K in `create${Capitalize<Singular>}`]: Queries<T>["create"];
} & {
  [
    K in `remove${Capitalize<Plural>}`
  ]: SQL.BelongsToManyRemoveAssociationsMixin<T, number>;
} & {
  [
    K in `remove${Capitalize<Singular>}`
  ]: SQL.BelongsToManyRemoveAssociationMixin<T, number>;
} & {
  [K in `has${Capitalize<Plural>}`]: SQL.BelongsToManyHasAssociationsMixin<
    T,
    number
  >;
} & {
  [K in `has${Capitalize<Singular>}`]: SQL.BelongsToManyHasAssociationMixin<
    T,
    number
  >;
} & {
  [K in `count${Capitalize<Plural>}`]: SQL.BelongsToManyCountAssociationsMixin;
};
