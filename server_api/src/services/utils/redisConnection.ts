import { createClient } from "redis";
import log from "../../utils/loggerTs.js";
import { normalizeRedisUrl } from "../../utils/redisUrl.js";

const url = process.env.REDIS_URL && normalizeRedisUrl(process.env.REDIS_URL);
const redisClient = createClient(
  !url
    ? {}
    : url.startsWith("rediss://")
      ? {
          url,
          pingInterval: 10000,
          socket: { tls: true, rejectUnauthorized: false },
        }
      : { url },
);

redisClient.on("error", (err) => log.error("Backend Redis client error", err));
redisClient.on("connect", () => log.info("Backend Redis client is connect"));
redisClient.on("reconnecting", () =>
  log.info("Backend  Redis client is reconnecting"),
);
redisClient.on("ready", () => log.info("Backend Redis client is ready"));

redisClient.connect().catch((error) => log.error(error));

export default redisClient;
