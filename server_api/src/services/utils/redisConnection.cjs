const redis = require("redis");
const log = require('../../utils/logger.cjs');

const { redisClientOptions } = require("../../utils/connectionPolicy.js");
const redisClient = redis.createClient({ ...redisClientOptions(process.env.REDIS_URL), pingInterval: 10000 });

redisClient.on("error", (err) =>
  log.error("Backend Redis client error", err)
);
redisClient.on("connect", () => log.info("Backend Redis client is connect"));
redisClient.on("reconnecting", () =>
  log.info("Backend  Redis client is reconnecting")
);
redisClient.on("ready", () => log.info("Backend Redis client is ready"));

redisClient.connect().catch(error => log.error("Backend Redis connection failed", { error }));

module.exports = redisClient;
