import type { Application } from "express";
import type { RedisClientType } from "@redis/client";
import { rateLimit } from "express-rate-limit";
import { createUrlPreviewRateLimitOptions } from "../services/urlPreviewRateLimiter.js";
import generateManifest from "../utils/manifest_generator.js";
import { samlAssertion } from "./sso.js";
import { pendingSubmissions } from "../pendingSubmissions.js";
import { visiblePostGroup } from "../authorization/content.js";
import index from "../controllers/index.js";
import news_feeds from "../services/controllers/news_feeds.js";
import activities from "../services/controllers/activities.js";
import notifications from "../services/controllers/notifications.js";
import recommendations from "../services/controllers/recommendations.js";
import posts from "../controllers/posts.js";
import groups from "../controllers/groups.js";
import communities from "../controllers/communities.js";
import domains from "../controllers/domains.js";
import organizations from "../controllers/organizations.js";
import points from "../controllers/points.js";
import users from "../controllers/users.js";
import categories from "../controllers/categories.js";
import images from "../controllers/images.js";
import externalIds from "../controllers/externalIds.js";
import ratings from "../controllers/ratings.js";
import bulkStatusUpdates from "../controllers/bulkStatusUpdates.js";
import videos from "../controllers/videos.js";
import audios from "../controllers/audios.js";
import legacyPosts from "../controllers/legacyPosts.js";
import legacyUsers from "../controllers/legacyUsers.js";
import legacyPages from "../controllers/legacyPages.js";

export function mountRoutes(app: Application, redisClient: RedisClientType) {
  app.use("/", index);
  app.use("/index.html", index);
  app.use("/domain", index);
  app.use("/community", index);
  app.use("/organization", index);
  app.use("/agent_bundle/*splat", index);
  app.use("/group", index);
  app.use("/post", index);
  app.use("/user", index);
  app.use("/admin", index);
  app.use("/survey*splat", index);
  app.use("/api/domains", domains);
  app.use("/api/organizations", organizations);
  app.use("/api/communities", communities);
  app.use("/api/groups", groups);
  app.use(
    "/api/pending",
    pendingSubmissions(posts, points, visiblePostGroup, groups),
  );
  app.use("/api/posts", posts);
  app.use(
    "/api/points/url_preview",
    rateLimit(createUrlPreviewRateLimitOptions(redisClient)),
  );
  app.use("/api/points", points);
  app.use("/api/images", images);
  app.use("/api/videos", videos);
  app.use("/api/audios", audios);
  app.use("/api/categories", categories);
  app.use("/api/externalIds", externalIds);
  app.use("/api/users", users);
  app.use("/api/news_feeds", news_feeds);
  app.use("/api/activities", activities);
  app.use("/api/notifications", notifications);
  app.use("/api/bulk_status_updates", bulkStatusUpdates);
  app.use("/api/recommendations", recommendations);
  app.use("/api/ratings", ratings);
  app.use("/ideas", legacyPosts);
  app.use("/users", legacyUsers);
  app.use("/pages", legacyPages);

  // Additional routes for authentication and other functionalities
  app.post("/authenticate_from_island_is", samlAssertion(true));
  app.post("/saml_assertion", samlAssertion(false));
  app.get("/manifest.json", generateManifest);
}
