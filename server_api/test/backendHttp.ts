import { checkCampaigns } from "./http/campaigns.js";
import { checkNews } from "./http/news.js";
import { checkGroupMerges } from "./http/groupMerge.js";
import { checkCopies } from "./http/copy.js";
import { checkTranslations } from "./http/translations.js";
import { checkExports } from "./http/exports.js";
import { checkModeration } from "./http/moderation.js";
import { checkAnalytics } from "./http/analytics.js";
import { checkMetadata, mountMetadata } from "./http/metadata.js";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import session from "express-session";
import { createClient } from "@redis/client";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import type { Database } from "../src/models/types.js";
import type {
  User,
  Domain,
  Community,
  Group,
} from "../src/models/instances.js";

import { checkMemory, mountMemory } from "./http/memory.js";
import { checkPairwise } from "./http/pairwise.js";
import { checkMedia } from "./http/media.js";
import { checkUsers } from "./http/users.js";
import { checkManagement } from "./http/management.js";
import { mountPages, checkPages } from "./http/pages.js";
import { checkImages } from "./http/images.js";
import { checkFeedRanges } from "./http/feedRanges.js";
import { checkFeeds } from "./http/feeds.js";
import { checkReportNotifications } from "./http/reportNotifications.js";
import { checkGroups } from "./http/groups.js";
import { checkContributions } from "./http/contributions.js";
import { checkPendingSubmissions } from "./http/pendingSubmissions.js";
import { checkCollections } from "./http/collections.js";
export interface HttpFixture {
  ctx: TestContext;
  db: Database;
  user: User;
  domain: Domain;
  community: Community;
  group: Group;
  request: (
    path: string,
    method?: string,
    body?: object,
    session?: boolean,
  ) => Promise<Response>;
  jobs: QueuedJob[];
  redisClient: {
    del: (key: string) => Promise<number>;
    get: (key: string) => Promise<string | null>;
    setEx: (key: string, seconds: number, value: string) => Promise<unknown>;
    ttl: (key: string) => Promise<number>;
  };
  origin: string;
}
export interface QueuedJob {
  name: string;
  data: unknown;
  priority?: string;
  options?: unknown;
}

export async function checkHttp(
  ctx: TestContext,
  db: Database,
  user: User,
  domain: Domain,
  community: Community,
  group: Group,
  jobs: QueuedJob[],
) {
  const app = express();
  const url = process.env.YP_TEST_REDIS_URL;
  assert.ok(url);
  const redis = createClient({ url });
  await redis.connect();
  ctx.after(() => redis.close());
  const prefix = randomUUID() + ":";
  const redisClient = {
    get isReady() {
      return redis.isReady;
    },
    get: (key: string) => redis.get(prefix + key),
    mGet: (keys: string[]) => redis.mGet(keys.map((key) => prefix + key)),
    del: (key: string) => redis.del(prefix + key),
    set: (
      key: string,
      value: string,
      options?: { expiration: { type: "EX"; value: number }; condition?: "NX" },
    ) => redis.set(prefix + key, value, options),
    ttl: (key: string) => redis.ttl(prefix + key),
    setEx: (key: string, seconds: number, value: string) =>
      redis.setEx(prefix + key, seconds, value),
    eval: (script: string, opts: { keys: string[]; arguments: string[] }) =>
      redis.eval(script, { ...opts, keys: opts.keys.map((k) => prefix + k) }),
  };
  app.use(express.json(), express.urlencoded({ extended: false }));
  const users = (await import("../src/controllers/users.js")).default;
  // Exercise Passport's real logIn, cookie rotation and deserialization for
  // account linking, independently of the stub sessions used by other tests.
  const { mountPassport } = await import("../src/application/sessions.js");
  const passportApp = express();
  passportApp.use(
    session({ secret: randomUUID(), resave: false, saveUninitialized: false }),
  );
  mountPassport(passportApp, (error) => ctx.diagnostic(String(error)));
  passportApp.use((req, _res, next) => {
    Object.assign(req, {
      ypDomain: domain,
      ypCommunity: community,
      redisClient,
    });
    next();
  });
  passportApp.post("/facebook", (req, res, next) => {
    if (!user.facebook_id) return res.sendStatus(401);
    const profile = {
      provider: "facebook",
      identifier: user.facebook_id,
      id: Number(user.facebook_id),
      nameDisplay: user.name,
    };
    req.logIn(profile, (error) => (error ? next(error) : res.sendStatus(200)));
  });
  passportApp.use("/users", users);
  app.use("/passport", passportApp);
  app.use((req, _res, next) => {
    const signedIn = req.get("x-test-session") === "owner";
    Object.assign(req, {
      ypDomain: domain,
      redisClient,
      ypCommunity: community,
      clientIp: "127.0.0.1",
      useragent: { source: "HTTP port test" },
      user: signedIn ? user : undefined,
      isAuthenticated: () => signedIn,
      sessionID: "test-participant",
      session: {
        id: "test-participant",
        destroy: (done: () => void) => done(),
      },
      logIn(record: User, done: () => void) {
        Object.assign(req, { user: record });
        done();
      },
      sso: {
        authenticate(
          _strategy: string,
          _options: object,
          _req: unknown,
          _res: unknown,
          done: () => void,
        ) {
          done();
        },
      },
    });
    next();
  });
  app.use("/users", users);
  app.use("/videos", (await import("../src/controllers/videos.js")).default);
  app.use("/audios", (await import("../src/controllers/audios.js")).default);
  app.use(
    "/legacy/users",
    (await import("../src/controllers/legacyUsers.js")).default,
  );
  const groups = (await import("../src/controllers/groups.js")).default;
  const posts = (await import("../src/controllers/posts.js")).default;
  const points = (await import("../src/controllers/points.js")).default;
  const { pendingSubmissions } = await import("../src/pendingSubmissions.js");
  const { visiblePostGroup } = await import("../src/authorization/content.js");
  app.use(
    "/pending",
    pendingSubmissions(posts, points, visiblePostGroup, groups),
  );
  app.use("/groups", groups);
  app.use(
    "/communities",
    (await import("../src/controllers/communities.js")).default,
  );
  app.use("/domains", (await import("../src/controllers/domains.js")).default);
  app.use("/posts", posts);
  app.use("/points", points);
  app.use(
    "/categories",
    (await import("../src/controllers/categories.js")).default,
  );
  app.use(
    "/organizations",
    (await import("../src/controllers/organizations.js")).default,
  );
  app.use("/ratings", (await import("../src/controllers/ratings.js")).default);
  app.use(
    "/externalIds",
    (await import("../src/controllers/externalIds.js")).default,
  );
  app.use(
    "/bulk_status_updates",
    (await import("../src/controllers/bulkStatusUpdates.js")).default,
  );
  app.use("/images", (await import("../src/controllers/images.js")).default);
  app.use(
    "/activities",
    (await import("../src/services/controllers/activities.js")).default,
  );
  app.use(
    "/news_feeds",
    (await import("../src/services/controllers/news_feeds.js")).default,
  );
  app.use(
    "/notifications",
    (await import("../src/services/controllers/notifications.js")).default,
  );
  app.use(
    "/recommendations",
    (await import("../src/services/controllers/recommendations.js")).default,
  );
  await mountPages(ctx, app);
  const { AllOurIdeasController } =
    await import("../src/controllers/allOurIdeas.js");
  app.use("/allOurIdeas", new AllOurIdeasController(new Map()).router);
  mountMemory(app);
  await mountMetadata(app, db);
  const auth = (await import("../src/authorization.cjs")).default;
  const errors: express.ErrorRequestHandler = (error, _req, res, next) => {
    if (error instanceof auth.UnauthorizedError) return res.sendStatus(401);
    next(error);
  };
  app.use(errors);
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const origin = "http://127.0.0.1:" + address.port;
    const request = (
      path: string,
      method = "GET",
      body?: object,
      session = true,
    ) =>
      fetch(origin + path, {
        method,
        body: body instanceof FormData ? body : body && JSON.stringify(body),
        redirect: "manual",
        headers: {
          ...(!(body instanceof FormData) && {
            "content-type": "application/json",
          }),
          "x-test-session": session ? "owner" : "guest",
        },
        signal: AbortSignal.timeout(5000),
      });
    const fixture = {
      ctx,
      db,
      user,
      domain,
      community,
      group,
      request,
      jobs,
      redisClient,
      origin,
    };
    await checkMedia(fixture);
    await checkGroups(fixture);
    await checkGroupMerges(fixture);
    await checkCampaigns(fixture);
    await checkExports(fixture);
    await checkCollections(fixture);
    await checkNews(fixture);
    await checkContributions(fixture);
    await checkPendingSubmissions(fixture);
    await checkUsers(fixture);
    await checkManagement(fixture);
    await checkImages(fixture);
    await checkFeeds(fixture);
    await checkReportNotifications(fixture);
    await checkFeedRanges(fixture);
    await checkPages(fixture);
    await checkPairwise(fixture);
    await checkTranslations(fixture);
    await checkCopies(fixture);
    await checkMemory(fixture);
    await checkMetadata(fixture);
    await checkAnalytics(fixture);
    await checkModeration(fixture);
  } finally {
    server.close();
    await once(server, "close");
  }
}
