import type * as SQL from "sequelize";

// Sequelize generates these accessors from the singular and plural aliases.
// Related records are present only when explicitly included in a query.
export type BelongsTo<Alias extends string, T extends SQL.Model> = {
  [K in Alias]?: T | null;
} & { [K in `get${Alias}`]: SQL.BelongsToGetAssociationMixin<T> } & {
  [K in `set${Alias}`]: SQL.BelongsToSetAssociationMixin<T, number>;
} & { [K in `create${Alias}`]: SQL.BelongsToCreateAssociationMixin<T> };

export type HasMany<
  Plural extends string,
  Singular extends string,
  T extends SQL.Model,
> = { [K in Plural]?: T[] } & {
  [K in `get${Plural}`]: SQL.HasManyGetAssociationsMixin<T>;
} & { [K in `set${Plural}`]: SQL.HasManySetAssociationsMixin<T, number> } & {
  [K in `add${Plural}`]: SQL.HasManyAddAssociationsMixin<T, number>;
} & { [K in `add${Singular}`]: SQL.HasManyAddAssociationMixin<T, number> } & {
  [K in `create${Singular}`]: SQL.HasManyCreateAssociationMixin<T>;
} & {
  [K in `remove${Plural}`]: SQL.HasManyRemoveAssociationsMixin<T, number>;
} & {
  [K in `remove${Singular}`]: SQL.HasManyRemoveAssociationMixin<T, number>;
} & { [K in `has${Plural}`]: SQL.HasManyHasAssociationsMixin<T, number> } & {
  [K in `has${Singular}`]: SQL.HasManyHasAssociationMixin<T, number>;
} & { [K in `count${Plural}`]: SQL.HasManyCountAssociationsMixin };

export type BelongsToMany<
  Plural extends string,
  Singular extends string,
  T extends SQL.Model,
> = { [K in Plural]?: T[] } & {
  [K in `get${Plural}`]: SQL.BelongsToManyGetAssociationsMixin<T>;
} & {
  [K in `set${Plural}`]: SQL.BelongsToManySetAssociationsMixin<T, number>;
} & {
  [K in `add${Plural}`]: SQL.BelongsToManyAddAssociationsMixin<T, number>;
} & {
  [K in `add${Singular}`]: SQL.BelongsToManyAddAssociationMixin<T, number>;
} & {
  [K in `create${Singular}`]: SQL.BelongsToManyCreateAssociationMixin<T>;
} & {
  [K in `remove${Plural}`]: SQL.BelongsToManyRemoveAssociationsMixin<T, number>;
} & {
  [K in `remove${Singular}`]: SQL.BelongsToManyRemoveAssociationMixin<
    T,
    number
  >;
} & {
  [K in `has${Plural}`]: SQL.BelongsToManyHasAssociationsMixin<T, number>;
} & {
  [K in `has${Singular}`]: SQL.BelongsToManyHasAssociationMixin<T, number>;
} & { [K in `count${Plural}`]: SQL.BelongsToManyCountAssociationsMixin };
