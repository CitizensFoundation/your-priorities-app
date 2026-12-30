import { QueryTypes, type Sequelize, type Transaction } from "sequelize";
import type { Database } from "./models/types.js";

async function tableExists(
  client: Sequelize,
  tableName: string,
  transaction?: Transaction,
) {
  const result = await client.query<{ exists: boolean }>(
    "SELECT to_regclass($1) IS NOT NULL AS exists",
    { bind: [`public.${tableName}`], type: QueryTypes.SELECT, transaction },
  );
  return result[0]?.exists === true;
}

async function columnExists(
  client: Sequelize,
  tableName: string,
  columnName: string,
) {
  const result = await client.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = $1
         AND column_name = $2
     ) AS exists`,
    { bind: [tableName, columnName], type: QueryTypes.SELECT },
  );
  return result[0]?.exists === true;
}

async function indexExists(client: Sequelize, indexName: string) {
  const result = await client.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1
       FROM pg_indexes
       WHERE schemaname = 'public'
         AND indexname = $1
     ) AS exists`,
    { bind: [indexName], type: QueryTypes.SELECT },
  );
  return result[0]?.exists === true;
}

const columns = [
  {
    table: "domains",
    name: "user_id",
    sql: 'ALTER TABLE "domains" ADD COLUMN IF NOT EXISTS user_id INTEGER',
  },
  {
    table: "domains",
    name: "only_admins_can_create_communities",
    sql: 'ALTER TABLE "domains" ADD COLUMN IF NOT EXISTS only_admins_can_create_communities BOOLEAN DEFAULT FALSE',
  },
  {
    table: "groups",
    name: "private_access_configuration",
    sql: 'ALTER TABLE "groups" ADD COLUMN IF NOT EXISTS private_access_configuration JSONB',
  },
];

// sync() creates missing tables, but on existing tables it creates indexes
// without adding the columns they reference. Prepare those tables first.
export async function migrateColumns(
  client: Sequelize,
  phase: "beforeSync" | "startup",
) {
  for (const { table, name, sql } of columns) {
    if (!(await tableExists(client, table))) {
      if (phase === "beforeSync") continue;
      throw new Error(`Cannot migrate: table "${table}" does not exist`);
    }
    if (await columnExists(client, table, name)) continue;
    console.log(`Running local migration: ${table}.${name}`);
    await client.query(sql);
    console.log(`Completed local migration: ${table}.${name}`);
  }
}

// Workers can start independently of the API. Only create the new table,
// without altering any existing model definitions on a production database.
export async function ensureBulkDispatchTable(client: Sequelize) {
  const table = "bulk_status_dispatches";
  if (await tableExists(client, table)) return;
  await client.transaction(async (transaction) => {
    // Concurrent CREATE TABLE IF NOT EXISTS can still race in pg_type when
    // both processes see an empty catalog. Recheck after acquiring the lock.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", {
      bind: [table],
      transaction,
    });
    if (await tableExists(client, table, transaction)) return;
    await client
      .getQueryInterface()
      .createTable(table, client.model("BulkStatusDispatch").getAttributes(), {
        transaction,
      });
  });
}

// Use the API connection for schema checks and DDL. The old pg client could
// select another database if both connection configurations were present.
// Concurrent index creation must stay outside a transaction.
export async function runLocalMigrations(
  database?: Pick<Database, "initialization" | "sequelize">,
) {
  const configured =
    process.env.NODE_ENV === "production"
      ? process.env.DATABASE_URL
      : process.env.YP_DEV_DATABASE_NAME;
  if (!database && !configured) {
    console.warn("Skipping local migrations: no database configuration found");
    return;
  }
  const db = database ?? (await import("./models/index.cjs")).default;
  await db.initialization;
  // Newly created tables may also need columns outside the model definitions.
  await migrateColumns(db.sequelize, "startup");
  await ensureBulkDispatchTable(db.sequelize);
  if (
    !(await indexExists(
      db.sequelize,
      "groups_private_access_configuration_idx",
    ))
  ) {
    await db.sequelize.query(
      `CREATE INDEX CONCURRENTLY IF NOT EXISTS groups_private_access_configuration_idx
       ON "groups" USING gin (private_access_configuration jsonb_path_ops)`,
    );
  }
}
