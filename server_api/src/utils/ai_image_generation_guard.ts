import { v4 as uuidv4 } from "uuid";
import type { YpRequest } from "../httpTypes.js";
import type {
  AcBackgroundJob,
  Community,
  Domain,
  Group,
} from "../models/instances.js";
import type { ModelRegistry } from "../models/types.js";
import type { DbId } from "../models/methods.js";
import models from "../models/index.cjs";
import log from "./loggerTs.js";

export type CollectionType = "group" | "community" | "domain";
type GenerationRequest = Pick<YpRequest, "body" | "user" | "redisClient">;
type Context = YpAiImageGenerationContext;
type Target = { collectionType: CollectionType; collectionId: DbId };
type Rejection = {
  allowed: false;
  status: number;
  body: Record<string, unknown>;
};
type Approved = {
  allowed: true;
  userId: number;
  generationContext: Context;
  internalData: {
    userId: number;
    generationContext: Context;
    imageType: YpAiGenerateImageTypes;
    collectionType: CollectionType;
    collectionId: number;
    createdAt: string;
    maxImagesPer24Hours: number;
    usedImagesInLast24Hours: number;
  };
};

const WINDOW_MS = 24 * 60 * 60 * 1000;
const WINDOW_TTL_SECONDS = 25 * 60 * 60;

export const GENERATION_CONTEXTS = {
  AOI_ICON_PUBLIC: "aoiIconPublic",
  AOI_ICON_ADMIN: "aoiIconAdmin",
  REGULAR_AI_IMAGE: "regularAiImage",
} as const;

const parseLimit = (name: string, defaultValue: number) => {
  const parsed = parseInt(process.env[name] || "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultValue;
};

const getLimitForContext = (generationContext: Context) => {
  switch (generationContext) {
    case GENERATION_CONTEXTS.AOI_ICON_PUBLIC:
      return parseLimit("AI_IMAGE_PUBLIC_AOI_ICON_LIMIT_PER_24H", 10);
    case GENERATION_CONTEXTS.AOI_ICON_ADMIN:
      return parseLimit("AI_IMAGE_ADMIN_AOI_ICON_LIMIT_PER_24H", 150);
    case GENERATION_CONTEXTS.REGULAR_AI_IMAGE:
      return parseLimit("AI_IMAGE_REGULAR_LIMIT_PER_24H", 25);
    default:
      return undefined;
  }
};

const deny = (status: number, body: Record<string, unknown>): Rejection => ({
  allowed: false,
  status,
  body,
});

type Collection = Group | Community | Domain;
async function loadCollection(
  db: ModelRegistry,
  type: CollectionType,
  id: number,
): Promise<Collection | null> {
  switch (type) {
    case "group":
      return db.Group.findOne({
        where: { id },
        attributes: [
          "id",
          "user_id",
          "access",
          "configuration",
          "community_id",
        ],
        include: [
          {
            model: db.Community,
            required: true,
            attributes: [
              "id",
              "user_id",
              "access",
              "configuration",
              "domain_id",
            ],
          },
        ],
      });
    case "community":
      return db.Community.findOne({
        where: { id },
        attributes: [
          "id",
          "user_id",
          "access",
          "configuration",
          "domain_id",
          "only_admins_can_create_groups",
        ],
      });
    case "domain":
      return db.Domain.findOne({
        where: { id },
        attributes: [
          "id",
          "access",
          "configuration",
          "only_admins_can_create_communities",
        ],
      });
  }
}

async function canGenerateForContext(
  collection: Collection,
  type: CollectionType,
  context: Context,
  imageType: unknown,
  userId: number,
) {
  const regular = context === GENERATION_CONTEXTS.REGULAR_AI_IMAGE;
  if (regular === (imageType === "icon")) return false;
  if (context === GENERATION_CONTEXTS.AOI_ICON_PUBLIC) {
    return (
      type === "group" &&
      !!(collection as Group).configuration?.allOurIdeas?.earl
    );
  }
  if (
    "user_id" in collection &&
    collection.user_id != null &&
    Number(collection.user_id) === Number(userId)
  )
    return true;
  if (type === "group") {
    const group = collection as Group;
    return (
      (await group.hasGroupAdmins([userId])) ||
      (regular && !!group.configuration?.allowGenerativeImages)
    );
  }
  if (type === "community") {
    const community = collection as Community;
    return (
      (await community.hasCommunityAdmins([userId])) ||
      (regular && !community.only_admins_can_create_groups)
    );
  }
  const domain = collection as Domain;
  return (
    (await domain.hasDomainAdmins([userId])) ||
    (regular && !domain.only_admins_can_create_communities)
  );
}
const rollingLimitScript = `
redis.call("ZREMRANGEBYSCORE", KEYS[1], "-inf", ARGV[1])
local count = redis.call("ZCARD", KEYS[1])
local limit = tonumber(ARGV[3])
if count >= limit then
  local oldest = redis.call("ZRANGE", KEYS[1], 0, 0, "WITHSCORES")
  local nextAllowedAt = 0
  if oldest[2] then
    nextAllowedAt = tonumber(oldest[2]) + tonumber(ARGV[5])
  end
  redis.call("EXPIRE", KEYS[1], tonumber(ARGV[6]))
  return {0, count, nextAllowedAt}
end
redis.call("ZADD", KEYS[1], ARGV[2], ARGV[4])
redis.call("EXPIRE", KEYS[1], tonumber(ARGV[6]))
return {1, count + 1, 0}
`;

const checkAndConsumeRateLimit = async (
  redisClient: YpRequest["redisClient"],
  generationContext: Context,
  userId: number,
): Promise<
  Rejection | { allowed: true; limit: number; usedImagesInLast24Hours: number }
> => {
  const limit = getLimitForContext(generationContext);
  if (!limit) {
    return {
      allowed: false,
      status: 400,
      body: { error: "invalid_generation_context" },
    };
  }

  if (!redisClient || typeof redisClient.eval !== "function") {
    log.error("Missing Redis client for AI image rate limit");
    return {
      allowed: false,
      status: 503,
      body: { error: "rate_limit_unavailable" },
    };
  }

  const now = Date.now();
  const oldestAllowed = now - WINDOW_MS;
  const key = `rate:aiImage:${generationContext}:user:${userId}`;
  const member = `${now}:${uuidv4()}`;

  const result = await redisClient.eval(rollingLimitScript, {
    keys: [key],
    arguments: [
      oldestAllowed.toString(),
      now.toString(),
      limit.toString(),
      member,
      WINDOW_MS.toString(),
      WINDOW_TTL_SECONDS.toString(),
    ],
  });

  if (!Array.isArray(result) || result.length < 3)
    return deny(503, { error: "rate_limit_unavailable" });
  const allowed = Number(result[0]) === 1;
  const usedImagesInLast24Hours = Number(result[1]);
  const nextAllowedAtMs = Number(result[2] || 0);

  if (allowed) {
    return {
      allowed: true,
      limit,
      usedImagesInLast24Hours,
    };
  }

  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((nextAllowedAtMs - now) / 1000),
  );

  return {
    allowed: false,
    status: 429,
    body: {
      error: "rate_limited",
      generationContext,
      maxImagesPer24Hours: limit,
      usedImagesInLast24Hours,
      nextImageAllowedAt: new Date(nextAllowedAtMs).toISOString(),
      retryAfterSeconds,
    },
  };
};

export function createImageGuard(db: ModelRegistry) {
  return async (
    req: GenerationRequest,
    { collectionType, collectionId }: Target,
  ): Promise<Approved | Rejection> => {
    const numericCollectionId = Number(collectionId);
    if (!Number.isInteger(numericCollectionId) || numericCollectionId <= 0) {
      return deny(400, { error: "invalid_collection_id" });
    }

    if (!req.user) {
      return deny(401, { error: "login_required" });
    }

    const generationContext: Context = req.body?.generationContext;
    if (!Object.values(GENERATION_CONTEXTS).includes(generationContext)) {
      return deny(400, { error: "invalid_generation_context" });
    }

    const collection = await loadCollection(
      db,
      collectionType,
      numericCollectionId,
    );
    if (!collection) {
      return deny(404, { error: "collection_not_found" });
    }

    const canGenerate = await canGenerateForContext(
      collection,
      collectionType,
      generationContext,
      req.body?.imageType,
      req.user.id,
    );

    if (!canGenerate) {
      return deny(403, { error: "image_generation_not_allowed" });
    }

    const rateLimit = await checkAndConsumeRateLimit(
      req.redisClient,
      generationContext,
      req.user.id,
    );

    if (!rateLimit.allowed) {
      return deny(rateLimit.status, rateLimit.body);
    }

    return {
      allowed: true,
      userId: req.user.id,
      generationContext,
      internalData: {
        userId: req.user.id,
        generationContext,
        imageType: req.body?.imageType,
        collectionType,
        collectionId: numericCollectionId,
        createdAt: new Date().toISOString(),
        maxImagesPer24Hours: rateLimit.limit,
        usedImagesInLast24Hours: rateLimit.usedImagesInLast24Hours,
      },
    };
  };
}
export const validateImageGenerationStartRequest = createImageGuard(models);

export function canPollImageGenerationJob(
  req: Pick<YpRequest, "user">,
  job: AcBackgroundJob | null,
): job is AcBackgroundJob {
  const data = job?.internal_data;
  return (
    !!req.user && !!data && "userId" in data && data.userId === req.user.id
  );
}
export const publicJobFields = (job: AcBackgroundJob) => ({
  id: job.id,
  progress: job.progress,
  error: job.error,
  data: job.data,
});
