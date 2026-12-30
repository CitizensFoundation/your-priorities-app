import { ipKeyGenerator, type Options } from "express-rate-limit";
import type { Request, Response } from "express";
import { RedisStore, type RedisReply } from "rate-limit-redis";
import type { RedisClientType } from "@redis/client";

const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_MAX_REQUESTS = 30;

const positiveIntegerOrDefault = (
  value: string | undefined,
  fallback: number,
) => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
};

const urlPreviewRateLimitKey = (req: Request) => {
  const userId = req.user?.id;
  if (userId !== undefined && userId !== null) {
    return `user:${userId}`;
  }
  const address = req.ip || req.socket?.remoteAddress || "unknown";
  return `ip:${ipKeyGenerator(address)}`;
};

const sendRateLimitResponse = (_req: Request, res: Response) => {
  res.status(429).send({
    error: {
      code: "PREVIEW_RATE_LIMITED",
      message: "Too many URL preview requests.",
    },
  });
};

const createUrlPreviewRateLimitOptions = (
  redisClient: Pick<RedisClientType, "sendCommand">,
  environment = process.env,
) =>
  ({
    windowMs: positiveIntegerOrDefault(
      environment.URL_PREVIEW_RATE_LIMIT_WINDOW_MS,
      DEFAULT_WINDOW_MS,
    ),
    max: positiveIntegerOrDefault(
      environment.URL_PREVIEW_RATE_LIMIT_MAX,
      DEFAULT_MAX_REQUESTS,
    ),
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: true,
    keyGenerator: urlPreviewRateLimitKey,
    store: new RedisStore({
      prefix: "rate-limit:url-preview:",
      sendCommand: (...args) => redisClient.sendCommand<RedisReply>(args),
    }),
    handler: sendRateLimitResponse,
  }) satisfies Partial<Options>;

export {
  DEFAULT_MAX_REQUESTS,
  DEFAULT_WINDOW_MS,
  createUrlPreviewRateLimitOptions,
  sendRateLimitResponse,
  urlPreviewRateLimitKey,
};
