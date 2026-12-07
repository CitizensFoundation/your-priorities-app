import { agentPostgresConfig, agentRedisOptions } from "./agentConnectionOptions.js";
import { sequelize } from "@policysynth/agents/dbModels/sequelize.js";
import sharedRedis from "@policysynth/agents/base/redisClient.js";
import { simpleAgentRedis } from "@policysynth/agents/base/simpleAgent.js";
import { developmentPostgresConnection } from "../utils/connectionPolicy.js";

for (const client of [sharedRedis, simpleAgentRedis]) Object.assign(client.options, agentRedisOptions);

sequelize?.addHook("beforeConnect", (config) => {
  if (agentPostgresConfig) {
    Object.assign(config, agentPostgresConfig, { dialectOptions: { ...config.dialectOptions, ...agentPostgresConfig.dialectOptions } });
  } else {
    const { host, ssl } = developmentPostgresConnection(process.env, config.host || "localhost");
    Object.assign(config, { host, dialectOptions: { ...config.dialectOptions, ssl } });
  }
});
