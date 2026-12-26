import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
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
    get: (key: string) => redis.get(prefix + key),
    setEx: (key: string, seconds: number, value: string) =>
      redis.setEx(prefix + key, seconds, value),
    eval: (script: string, opts: { keys: string[]; arguments: string[] }) =>
      redis.eval(script, { ...opts, keys: opts.keys.map((k) => prefix + k) }),
  };
  app.use(express.json());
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
    });
    next();
  });
  app.use("/videos", (await import("../src/controllers/videos.js")).default);
  app.use("/audios", (await import("../src/controllers/audios.js")).default);
  app.use(
    "/legacy/users",
    (await import("../src/controllers/legacyUsers.js")).default,
  );
  app.use("/groups", (await import("../src/controllers/groups.js")).default);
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
        body: body && JSON.stringify(body),
        redirect: "manual",
        headers: {
          "content-type": "application/json",
          "x-test-session": session ? "owner" : "guest",
        },
        signal: AbortSignal.timeout(5000),
      });
    await ctx.test(
      "legacy redirects keep the domain constraint and old slug format",
      async () => {
        await user.update({
          legacy_new_domain_id: domain.id,
          legacy_user_id: 58,
        });
        const response = await request("/legacy/users/58-old-slug");
        assert.equal(response.status, 301);
        assert.equal(
          response.headers.get("location"),
          origin + "/user/" + user.id,
        );
        await user.update({ legacy_new_domain_id: domain.id + 1 });
        assert.equal((await request("/legacy/users/58-old-slug")).status, 404);
      },
    );
    await ctx.test(
      "video previews and counters use the signed-in owner and ordered images",
      async () => {
        const video = await db.Video.create({
          user_id: user.id,
          ip_address: "127.0.0.1",
          user_agent: "test",
          meta: {
            fileKey: "preview.mp4",
            endPoint: "example.invalid",
            publicBucket: "media",
            thumbnailBucket: "thumbs",
          },
        });
        const base = "/videos/" + video.id;
        assert.equal(
          (await request(base + "/formatsAndImages", "GET", undefined, false))
            .status,
          401,
        );
        assert.equal(
          (await request(base + "/setVideoCover", "PUT", { frameIndex: 3 }))
            .status,
          200,
        );
        assert.equal(
          (await video.reload()).public_meta?.selectedVideoFrameIndex,
          3,
        );
        await new Promise<void>((resolve, reject) =>
          db.Video.setupThumbnailsAfterTranscoding(
            video,
            20,
            {
              user: { id: user.id },
            } as import("../src/httpTypes.js").YpRequest,
            (error) => (error ? reject(error) : resolve()),
          ),
        );
        const response = await request(base + "/formatsAndImages");
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), {
          previewVideoUrl: db.Video.getFullUrl(video.meta),
          videoImages: [
            db.Video.getThumbnailUrl(video, 1),
            db.Video.getThumbnailUrl(video, 2),
          ],
        });
        assert.equal(
          (
            await request("/videos/videoView", "PUT", {
              longPlaytime: true,
              videoId: video.id,
            })
          ).status,
          200,
        );
        assert.equal(Number((await video.reload()).long_views), 1);
        assert.equal(
          (
            await request("/audios/999/getTranscodingJobStatus", "PUT", {
              jobId: 1,
            })
          ).status,
          404,
        );
      },
    );

    await ctx.test(
      "creating a group registers the owner and queues moderation in order",
      async () => {
        const start = jobs.length;
        const response = await request("/groups/" + community.id, "POST", {
          name: "New group",
          public: true,
          canVote: true,
          groupType: "0",
        });
        assert.equal(response.status, 200);
        const { id } = (await response.json()) as { id: number };
        const newGroup = await db.Group.findByPk(id, { rejectOnEmpty: true });
        assert.equal(newGroup.configuration?.canVote, true);
        assert.ok(await newGroup.hasGroupUser(user.id));
        assert.ok(await newGroup.hasGroupAdmin(user.id));
        assert.deepEqual(
          jobs
            .slice(start)
            .filter((j) =>
              ["process-similarities", "process-moderation"].includes(j.name),
            ),
          [
            {
              name: "process-similarities",
              priority: "low",
              data: { groupId: id, type: "update-collection" },
              options: undefined,
            },
            {
              name: "process-moderation",
              priority: "high",
              data: {
                collectionId: id,
                collectionType: "group",
                type: "estimate-collection-toxicity",
              },
              options: undefined,
            },
            {
              name: "process-moderation",
              priority: "medium",
              data: {
                collectionId: id,
                collectionType: "group",
                type: "collection-review-and-annotate-images",
              },
              options: undefined,
            },
          ],
        );
      },
    );
    await ctx.test(
      "anonymization requires an editor and gives a seven-day notification window",
      async () => {
        const path = "/groups/" + group.id + "/anonymize_content";
        const start = jobs.length;
        assert.ok(
          (await request(path, "DELETE", undefined, false)).status >= 400,
        );
        assert.equal(jobs.length, start);
        assert.equal((await request(path, "DELETE")).status, 200);
        const common = {
          groupId: group.id,
          groupName: group.name,
          userId: user.id,
        };
        const delay = 604800000;
        assert.deepEqual(jobs.slice(start), [
          {
            name: "process-anonymization",
            priority: "high",
            data: { type: "notify-group-users", ...common, delayMs: delay },
            options: undefined,
          },
          {
            name: "process-anonymization",
            priority: "high",
            data: {
              type: "anonymize-group-content",
              ...common,
              useNotification: true,
              resetCounters: true,
            },
            options: { delay },
          },
        ]);
      },
    );
    await ctx.test(
      "a cached group folder includes member-only groups only for the signed-in member",
      async () => {
        const parent = await db.Community.create({
          name: "Public community",
          hostname: "open",
          user_id: user.id,
          domain_id: domain.id,
          access: 0,
          ip_address: "127.0.0.1",
          user_agent: "test",
        });
        const common = {
          user_id: user.id,
          community_id: parent.id,
          access: 0,
          status: "active",
          configuration: {},
        };
        const folder = await db.Group.create({
          ...common,
          name: "Folder",
          is_group_folder: true,
        });
        const publicGroup = await db.Group.create({
          ...common,
          name: "Public",
          in_group_folder_id: folder.id,
        });
        const privateGroup = await db.Group.create({
          ...common,
          name: "Private",
          in_group_folder_id: folder.id,
          access: db.Group.ACCESS_SECRET,
        });
        await privateGroup.addGroupUser(user.id);
        const video = await db.Video.create({
          user_id: user.id,
          ip_address: "127.0.0.1",
          user_agent: "test",
          viewable: true,
        });
        await publicGroup.addGroupLogoVideo(video);
        const path = "/groups/" + folder.id + "/groupFolder";
        const signedIn = await request(path);
        assert.equal(signedIn.status, 200);
        type Folder = {
          group: {
            Groups: { id: number; GroupLogoVideos: { id: number }[] }[];
          };
        };
        const groups = ((await signedIn.json()) as Folder).group.Groups;
        assert.deepEqual(
          groups.map((g: { id: number }) => g.id),
          [privateGroup.id, publicGroup.id],
        );
        const key =
          "cache:groups_folder:" + folder.id + ":" + db.Group.ACCESS_SECRET;
        assert.deepEqual(
          JSON.parse((await redisClient.get(key))!).map(
            (g: { id: number }) => g.id,
          ),
          [publicGroup.id],
        );
        const signedOut = await request(path, "GET", undefined, false);
        assert.equal(signedOut.status, 200);
        const visible = ((await signedOut.json()) as Folder).group.Groups;
        assert.deepEqual(
          visible.map((g: { id: number }) => g.id),
          [publicGroup.id],
        );
        assert.equal(visible[0].GroupLogoVideos[0].id, video.id);
        const answers = [{ value: "ok" }];
        const survey = await request(
          "/groups/" + publicGroup.id + "/survey",
          "POST",
          { structuredAnswers: answers },
          false,
        );
        assert.equal(survey.status, 200);
        const post = await db.Post.unscoped().findOne({
          where: { group_id: publicGroup.id },
          rejectOnEmpty: true,
        });
        assert.equal(post.status, "blocked");
        assert.notEqual(post.user_id, user.id);
        assert.deepEqual(post.public_data?.structuredAnswersJson, answers);
      },
    );
    await ctx.test(
      "the group post list loads its associated data and replays the cached response",
      async () => {
        const path = "/groups/" + group.id + "/posts/top/null/open";
        const first = await request(path);
        assert.equal(first.status, 200);
        const body = (await first.json()) as { posts: { id: number }[] };
        assert.ok(Array.isArray(body.posts));
        assert.deepEqual(await (await request(path)).json(), body);
      },
    );

    await ctx.test(
      "image jobs use the authenticated owner and keep rate limit data private",
      async () => {
        const base = "/groups/" + group.id + "/";
        const start = jobs.length;
        const body = {
          generationContext: "regularAiImage",
          imageType: "logo",
          prompt: "Test logo",
        };
        const invalid = await request(
          base + "start_generating/ai_image",
          "POST",
          { ...body, imageGenerationProfile: "constructor" },
        );
        assert.equal(invalid.status, 400);
        assert.equal(jobs.length, start);
        const response = await request(
          base + "start_generating/ai_image",
          "POST",
          body,
        );
        assert.equal(response.status, 200);
        const { jobId } = (await response.json()) as { jobId: number };
        const job = await db.AcBackgroundJob.findByPk(jobId, {
          rejectOnEmpty: true,
        });
        assert.equal(jobs[start].name, "process-generative-ai");
        assert.equal(jobs[start].priority, "critical");
        assert.ok(job.internal_data && "userId" in job.internal_data);
        assert.equal(job.internal_data.userId, user.id);
        const path = base + jobId + "/poll_for_generating_ai_image";
        assert.deepEqual(await (await request(path)).json(), {
          id: jobId,
          progress: 5,
          error: null,
          data: {},
        });
        await job.update({
          internal_data: { ...job.internal_data, userId: user.id + 1 },
        });
        assert.equal((await request(path)).status, 404);
      },
    );
  } finally {
    server.close();
    await once(server, "close");
  }
}
