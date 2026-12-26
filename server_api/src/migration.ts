import { QueryTypes, type Sequelize } from "sequelize";
import type { Database } from "./models/types.js";

type LocalMigration = {
  name: string;
  isNeeded: (client: Sequelize) => Promise<boolean>;
  run: (client: Sequelize) => Promise<void>;
};

async function tableExists(client: Sequelize, tableName: string) {
  const result = await client.query<{ exists: boolean }>(
    "SELECT to_regclass($1) IS NOT NULL AS exists",
    { bind: [`public.${tableName}`], type: QueryTypes.SELECT },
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

const migrations: LocalMigration[] = [
  {
    name: "domains.user_id",
    isNeeded: async (client) => {
      if (!(await tableExists(client, "domains"))) {
        throw new Error('Cannot migrate: table "domains" does not exist');
      }

      return !(await columnExists(client, "domains", "user_id"));
    },
    run: async (client) => {
      await client.query(
        'ALTER TABLE "domains" ADD COLUMN IF NOT EXISTS user_id INTEGER',
      );
    },
  },
  {
    name: "domains.only_admins_can_create_communities",
    isNeeded: async (client) => {
      if (!(await tableExists(client, "domains"))) {
        throw new Error('Cannot migrate: table "domains" does not exist');
      }

      return !(await columnExists(
        client,
        "domains",
        "only_admins_can_create_communities",
      ));
    },
    run: async (client) => {
      await client.query(
        'ALTER TABLE "domains" ADD COLUMN IF NOT EXISTS only_admins_can_create_communities BOOLEAN DEFAULT FALSE',
      );
    },
  },
  {
    name: "groups.private_access_configuration",
    isNeeded: async (client) => {
      if (!(await tableExists(client, "groups"))) {
        throw new Error('Cannot migrate: table "groups" does not exist');
      }

      const hasColumn = await columnExists(
        client,
        "groups",
        "private_access_configuration",
      );
      const hasIndex = await indexExists(
        client,
        "groups_private_access_configuration_idx",
      );

      return !hasColumn || !hasIndex;
    },
    run: async (client) => {
      await client.query(
        'ALTER TABLE "groups" ADD COLUMN IF NOT EXISTS private_access_configuration JSONB',
      );
      await client.query(
        `CREATE INDEX CONCURRENTLY IF NOT EXISTS groups_private_access_configuration_idx
         ON "groups" USING gin (private_access_configuration jsonb_path_ops)`,
      );
    },
  },
];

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
  // On the first development startup, sync creates the tables checked below.
  await db.initialization;
  for (const migration of migrations) {
    if (await migration.isNeeded(db.sequelize)) {
      console.log(`Running local migration: ${migration.name}`);
      await migration.run(db.sequelize);
      console.log(`Completed local migration: ${migration.name}`);
    }
  }
}
