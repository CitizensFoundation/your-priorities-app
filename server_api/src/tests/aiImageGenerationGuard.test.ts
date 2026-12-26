import type { ModelRegistry } from "../models/types.js";
import type { Community, Domain } from "../models/instances.js";
import type { YpRequest } from "../httpTypes.js";
import test from "node:test";
import assert from "node:assert/strict";
process.env.NODE_ENV = "test";
delete process.env.FORCE_DB_SYNC;
delete process.env.FORCE_DB_INDEX_SYNC;
const { createImageGuard } =
  await import("../utils/ai_image_generation_guard.js");

const loadGuard = ({
  community,
  domain,
}: {
  community?: Pick<
    Community,
    "id" | "user_id" | "only_admins_can_create_groups" | "hasCommunityAdmins"
  >;
  domain?: Pick<
    Domain,
    "id" | "only_admins_can_create_communities" | "hasDomainAdmins"
  >;
}) => ({
  validateImageGenerationStartRequest: createImageGuard({
    Community: {
      async findOne() {
        return community;
      },
    },
    Domain: {
      async findOne() {
        return domain;
      },
    },
  } as unknown as ModelRegistry),
});

const allowedRedisClient = {
  async eval() {
    return [1, 1, 0];
  },
} as unknown as YpRequest["redisClient"];

test("allows logged-in regular domain image generation when community creation is open", async () => {
  const guard = loadGuard({
    domain: {
      id: 3,
      only_admins_can_create_communities: false,
      async hasDomainAdmins() {
        return false;
      },
    },
  });

  const result = await guard.validateImageGenerationStartRequest(
    {
      user: { id: 42 },
      redisClient: allowedRedisClient,
      body: {
        generationContext: "regularAiImage",
        imageType: "logo",
      },
    },
    {
      collectionType: "domain",
      collectionId: 3,
    },
  );

  assert.equal(result.allowed, true);
  assert.equal(result.userId, 42);
});

test("denies non-admin regular domain image generation when only admins can create communities", async () => {
  const guard = loadGuard({
    domain: {
      id: 3,
      only_admins_can_create_communities: true,
      async hasDomainAdmins() {
        return false;
      },
    },
  });

  const result = await guard.validateImageGenerationStartRequest(
    {
      user: { id: 42 },
      redisClient: allowedRedisClient,
      body: {
        generationContext: "regularAiImage",
        imageType: "logo",
      },
    },
    {
      collectionType: "domain",
      collectionId: 3,
    },
  );

  assert.equal(result.allowed, false);
  assert.equal(result.status, 403);
  assert.deepEqual(result.body, { error: "image_generation_not_allowed" });
});

test("allows logged-in regular community image generation when group creation is open", async () => {
  const guard = loadGuard({
    community: {
      id: 4,
      user_id: 10,
      only_admins_can_create_groups: false,
      async hasCommunityAdmins() {
        return false;
      },
    },
  });

  const result = await guard.validateImageGenerationStartRequest(
    {
      user: { id: 42 },
      redisClient: allowedRedisClient,
      body: {
        generationContext: "regularAiImage",
        imageType: "logo",
      },
    },
    {
      collectionType: "community",
      collectionId: 4,
    },
  );

  assert.equal(result.allowed, true);
  assert.equal(result.userId, 42);
});

test("denies non-admin regular community image generation when only admins can create groups", async () => {
  const guard = loadGuard({
    community: {
      id: 4,
      user_id: 10,
      only_admins_can_create_groups: true,
      async hasCommunityAdmins() {
        return false;
      },
    },
  });

  const result = await guard.validateImageGenerationStartRequest(
    {
      user: { id: 42 },
      redisClient: allowedRedisClient,
      body: {
        generationContext: "regularAiImage",
        imageType: "logo",
      },
    },
    {
      collectionType: "community",
      collectionId: 4,
    },
  );

  assert.equal(result.allowed, false);
  assert.equal(result.status, 403);
  assert.deepEqual(result.body, { error: "image_generation_not_allowed" });
});
