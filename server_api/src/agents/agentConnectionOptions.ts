import { parse } from "node:url";
import { redisOptions, sequelizePostgresConfig } from "../utils/connectionPolicy.js";

// Evaluate before loading Policy Synth modules that parse the URL at import time.
export const agentRedisOptions = redisOptions(process.env.REDIS_AGENT_URL || process.env.REDIS_URL);

function productionDatabase() {
  if (process.env.NODE_ENV !== "production") return;
  const value = process.env.DATABASE_URL ?? "";
  const config = sequelizePostgresConfig(value);
  // Sequelize also parses this URI with node:url during dependency evaluation.
  try { parse(value, true); } catch { throw new Error("Invalid DATABASE_URL"); }
  return config;
}
export const agentPostgresConfig = productionDatabase();
