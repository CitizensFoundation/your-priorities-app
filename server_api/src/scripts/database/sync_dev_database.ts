import { Client, escapeIdentifier } from "pg";
import { CommandError, runCommand } from "../command.js";
import { syncDatabase } from "./sync_database.js";

export async function ensureDevelopmentDatabase() {
  if (process.env.NODE_ENV === "production")
    throw new CommandError(
      "Development database setup cannot run in production",
    );
  const name = process.env.YP_DEV_DATABASE_NAME ?? "yrpri_dev";
  if (!name.trim() || name.includes("\0") || Buffer.byteLength(name) > 63)
    throw new CommandError("Invalid database name");
  const client = new Client({
    database: "postgres",
    host: process.env.YP_DEV_DATABASE_HOST ?? "localhost",
    port: Number(process.env.YP_DEV_DATABASE_PORT ?? 5432),
    user: process.env.YP_DEV_DATABASE_USERNAME,
    password: process.env.YP_DEV_DATABASE_PASSWORD,
    ssl: false,
  });
  await client.connect();
  try {
    const { rowCount } = await client.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [name],
    );
    if (!rowCount)
      await client.query("CREATE DATABASE " + escapeIdentifier(name));
  } finally {
    await client.end();
  }
  // Have Sequelize connect to the same database checked above.
  process.env.YP_DEV_DATABASE_NAME = name;
}

if (import.meta.main) await runCommand(syncDatabase, ensureDevelopmentDatabase);
