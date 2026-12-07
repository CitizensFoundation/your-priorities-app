import { applicationPostgresConfig, hasApplicationDatabase } from "./utils/connectionPolicy.js";
import { createRequire } from "module";

type PgQueryResult = {
  rows: Array<Record<string, any>>;
};

type PgClient = {
  connect: () => Promise<void>;
  end: () => Promise<void>;
  query: (text: string, values?: any[]) => Promise<PgQueryResult>;
};

type PgClientConfig = {
  connectionString?: string;
  database?: string;
  user?: string;
  password?: string;
  host?: string;
  port?: number;
  ssl?: false | { rejectUnauthorized: boolean };
};

type LocalMigration = {
  name: string;
  isNeeded: (client: PgClient) => Promise<boolean>;
  run: (client: PgClient) => Promise<void>;
};

const require = createRequire(import.meta.url);
const { Client } = require("pg") as {
  Client: new (config: PgClientConfig) => PgClient;
};

async function tableExists(client: PgClient, tableName: string) {
  const result = await client.query(
    "SELECT to_regclass($1) IS NOT NULL AS exists",
    [`public.${tableName}`]
  );
  return result.rows[0]?.exists === true;
}

async function columnExists(
  client: PgClient,
  tableName: string,
  columnName: string
) {
  const result = await client.query(
    `SELECT EXISTS (
       SELECT 1
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = $1
         AND column_name = $2
     ) AS exists`,
    [tableName, columnName]
  );
  return result.rows[0]?.exists === true;
}

async function indexExists(client: PgClient, indexName: string) {
  const result = await client.query(
    `SELECT EXISTS (
       SELECT 1
       FROM pg_indexes
       WHERE schemaname = 'public'
         AND indexname = $1
     ) AS exists`,
    [indexName]
  );
  return result.rows[0]?.exists === true;
}

const migrations: LocalMigration[] = [
  {
    name: "password recovery delivery",
    isNeeded: async client => !(await columnExists(client, "users", "reset_password_verifier")) ||
      !(await columnExists(client, "yp_password_recovery_outbox", "pool_id")) ||
      !(await columnExists(client, "yp_password_recovery_signer", "pool_id")),
    run: async client => {
      // Serialize initial creation when API replicas start together.
      await client.query("BEGIN");
      try {
        await client.query("SELECT pg_advisory_xact_lock(hashtext('yp.password-recovery.schema'))");
        await client.query(`CREATE TABLE IF NOT EXISTS yp_password_recovery_outbox (
          activity_id bigint PRIMARY KEY, expires_at timestamptz NOT NULL, pool_id text NOT NULL)`);
        await client.query(`CREATE TABLE IF NOT EXISTS yp_password_recovery_signer (
          instance_id uuid PRIMARY KEY, key_ids text[] NOT NULL, valid_until timestamptz NOT NULL, pool_id text NOT NULL)`);
        // Earlier preview rows have no provable pool. Leave them unclaimed until expiry.
        await client.query("ALTER TABLE yp_password_recovery_outbox ADD COLUMN IF NOT EXISTS pool_id text");
        await client.query("ALTER TABLE yp_password_recovery_signer ADD COLUMN IF NOT EXISTS pool_id text");
        await client.query("CREATE INDEX IF NOT EXISTS yp_recovery_pool_activity ON yp_password_recovery_outbox (pool_id, activity_id)");
        await client.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_password_verifier varchar(255)");
        await client.query(`UPDATE users SET reset_password_verifier = reset_password_token, reset_password_token = NULL
          WHERE reset_password_token ~ '^sha256:[0-9a-f]{64}$'`);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    },
  },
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
        'ALTER TABLE "domains" ADD COLUMN IF NOT EXISTS user_id INTEGER'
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
        "only_admins_can_create_communities"
      ));
    },
    run: async (client) => {
      await client.query(
        'ALTER TABLE "domains" ADD COLUMN IF NOT EXISTS only_admins_can_create_communities BOOLEAN DEFAULT FALSE'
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
        "private_access_configuration"
      );
      const hasIndex = await indexExists(
        client,
        "groups_private_access_configuration_idx"
      );

      return !hasColumn || !hasIndex;
    },
    run: async (client) => {
      await client.query(
        'ALTER TABLE "groups" ADD COLUMN IF NOT EXISTS private_access_configuration JSONB'
      );
      await client.query(
        `CREATE INDEX CONCURRENTLY IF NOT EXISTS groups_private_access_configuration_idx
         ON "groups" USING gin (private_access_configuration jsonb_path_ops)`
      );
    },
  },
];

export async function runLocalMigrations() {
  if (!hasApplicationDatabase()) {
    console.warn("Skipping local migrations: no application database configured");
    return;
  }
  const client = new Client(applicationPostgresConfig());
  await client.connect();

  try {
    for (const migration of migrations) {
      if (await migration.isNeeded(client)) {
        console.log(`Running local migration: ${migration.name}`);
        await migration.run(client);
        console.log(`Completed local migration: ${migration.name}`);
      }
    }
  } finally {
    await client.end();
  }
}
