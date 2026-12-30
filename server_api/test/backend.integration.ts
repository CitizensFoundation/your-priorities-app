import type { AcActivity } from "../src/models/instances.js";
import { attachedVideos } from "../src/models/contentVideos.js";
import { checkModelQueries } from "./modelQueries.js";
import { checkWorkerStartup } from "./workers/startup.js";
import { checkCommands } from "./scripts/index.js";
import { checkStartup } from "./http/startup.js";
import type { YpRequest } from "../src/httpTypes.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { Transaction } from "sequelize";
import { completed } from "../src/utils/callback.js";
import { checkWorkers } from "./workers/index.js";
import { checkHttp, type QueuedJob } from "./backendHttp.js";

for (const key of [
  "FORCE_DB_SYNC",
  "FORCE_DB_INDEX_SYNC",
  "AIRBRAKE_PROJECT_ID",
  "REDIS_URL",
  "REDIS_WORKER_URL",
]) {
  delete process.env[key];
}
// Ensure any late-loaded worker can only use the disposable Redis endpoint.
if (process.env.YP_TEST_REDIS_URL)
  process.env.REDIS_URL = process.env.YP_TEST_REDIS_URL;
process.env.MAIN_WORKER_QUEUE_NAME = "backend-test-" + randomUUID();
process.env.NODE_ENV = "test";
process.env.WINSTON_LOG_LEVEL = "none";
process.env.AWS_EC2_METADATA_DISABLED = "true";
for (const key of [
  "AC_ANALYTICS_BASE_URL",
  "AC_ANALYTICS_POST_ACTIONS_ENABLED",
  "AC_ANALYTICS_KEY",
  "OPENAI_API_KEY",
  "PLAUSIBLE_API_KEY",
  "PLAUSIBLE_BASE_URL",
  "PLAUSIBLE_SITE_NAME",
  "PLAUSIBLE_EVENT_BASE_URL",
  "PAIRWISE_API_HOST",
  "PAIRWISE_USERNAME",
  "PAIRWISE_PASSWORD",
  "AC_ANALYTICS_CLUSTER_ID",
])
  delete process.env[key];

test(
  "BullMQ delivers one job and ignores duplicate worker registration",
  { timeout: 15000 },
  async () => {
    const url = process.env.YP_TEST_REDIS_URL;
    assert.ok(url, "Set YP_TEST_REDIS_URL to a disposable Redis server");
    const { YpQueue, queueOptions } =
      await import("../src/services/workers/queue.js");
    const queue = new YpQueue(
      queueOptions({ REDIS_URL: url, MAIN_QUEUE_NAME: "test-" + randomUUID() }),
    );
    try {
      const delivered = Promise.withResolvers<number>();
      queue.process("process-activity", 1, (job, done) => {
        delivered.resolve(Number(job.data.id));
        done();
      });
      queue.process("process-activity", 2, (_job, done) => {
        delivered.reject(new Error("duplicate worker"));
        done();
      });
      queue.add("process-activity", { id: 317 }, "critical");
      assert.equal(await delivered.promise, 317);
      assert.equal(
        await queue.getQueue("process-activity").getWorkersCount(),
        1,
      );
    } finally {
      await queue.close();
    }
  },
);

test("PostgreSQL sync, joins, category images, background jobs and transaction cleanup", async (ctx) => {
  const database = process.env.YP_TEST_DATABASE_NAME;
  assert.ok(
    database?.endsWith("_test"),
    "Use a new, empty YP_TEST_DATABASE_NAME ending in _test",
  );
  // Point the app's model singleton at the same disposable database as the
  // integration fixture. Never inherit development connection settings here.
  for (const key of [
    "DATABASE_NAME",
    "DATABASE_HOST",
    "DATABASE_PORT",
    "DATABASE_USERNAME",
    "DATABASE_PASSWORD",
  ]) {
    const value = process.env["YP_TEST_" + key];
    if (value === undefined) delete process.env["YP_DEV_" + key];
    else process.env["YP_DEV_" + key] = value;
  }
  process.env.YP_DEV_DATABASE_HOST ??= "127.0.0.1";
  // The agent connection uses the PolicySynth environment variable names.
  for (const key of ["PSQL_DB_NAME", "PSQL_DB_USER", "PSQL_DB_PASS"])
    delete process.env[key];
  process.env.DB_HOST = process.env.YP_DEV_DATABASE_HOST;
  process.env.DB_PORT = process.env.YP_DEV_DATABASE_PORT ?? "5432";
  process.env.DB_POOL_MIN = "0";
  const { default: models } = await import("../src/models/index.cjs");
  const { sequelize } = models;
  try {
    assert.equal(sequelize.getDatabaseName(), database);
    const query = sequelize.getQueryInterface();
    assert.deepEqual(
      await query.showAllTables(),
      [],
      "Integration database must be empty",
    );
    const { ensureBulkDispatchTable, runLocalMigrations } =
      await import("../src/migration.js");
    const startup = () =>
      runLocalMigrations({
        sequelize,
        initialization: sequelize.sync().then(() => {}),
      });
    const checkPrivateAccess = async () => {
      assert.equal(
        (await query.describeTable("groups")).private_access_configuration
          ?.type,
        "JSONB",
      );
      const [indexes] = await sequelize.query(
        `SELECT indexname FROM pg_indexes
         WHERE schemaname = 'public' AND tablename = 'groups'
           AND indexdef LIKE '%USING gin (private_access_configuration jsonb_path_ops)%'`,
      );
      assert.deepEqual(indexes, [
        { indexname: "groups_private_access_configuration_idx" },
      ]);
    };
    await ctx.test(
      "first startup waits for sync and a restart keeps one private access index",
      async () => {
        await assert.rejects(
          runLocalMigrations({ sequelize }),
          /table "domains" does not exist/,
        );
        await startup();
        await startup();
        const columns = await query.describeTable("domains");
        assert.ok(columns.user_id);
        assert.ok(columns.only_admins_can_create_communities);
        await checkPrivateAccess();
      },
    );
    await ctx.test(
      "startup upgrades existing groups before syncing indexes and preserves their data",
      async () => {
        const legacy = await models.Group.create({
          name: "Existing group",
          access: 0,
        });
        await query.removeColumn("groups", "private_access_configuration");
        try {
          await startup();
          await startup();
          await checkPrivateAccess();
          assert.equal((await legacy.reload()).name, "Existing group");
        } finally {
          await runLocalMigrations({ sequelize });
          await legacy.destroy();
        }
      },
    );
    await ctx.test(
      "parallel worker and API startup safely create a missing dispatch table",
      async () => {
        await query.dropTable("bulk_status_dispatches");
        await Promise.all([
          runLocalMigrations({ sequelize }),
          ensureBulkDispatchTable(sequelize),
          ensureBulkDispatchTable(sequelize),
        ]);
        const columns = await query.describeTable("bulk_status_dispatches");
        assert.ok(
          columns.activity_id.primaryKey &&
            columns.bulk_status_update_id.primaryKey,
        );
      },
    );
    await ctx.test(
      "startup without model sync upgrades existing tables and indexes",
      async () => {
        await query.dropTable("bulk_status_dispatches");
        await query.removeColumn(
          "domains",
          "only_admins_can_create_communities",
        );
        await query.removeColumn("groups", "private_access_configuration");
        await runLocalMigrations({ sequelize });
        const outbox = await query.describeTable("bulk_status_dispatches");
        assert.ok(
          outbox.activity_id.primaryKey &&
            outbox.bulk_status_update_id.primaryKey,
        );
        assert.ok(
          (await query.describeTable("domains"))
            .only_admins_can_create_communities,
        );
        await checkPrivateAccess();
      },
    );
    const tables = await query.showAllTables();
    assert.equal(tables.length, 82);
    for (const model of Object.values(sequelize.models))
      assert.ok(tables.includes(model.tableName), model.tableName);

    const client = { ip_address: "127.0.0.1", user_agent: "port test" };
    const user = await models.User.create({
      name: "Tester",
      email: "test@example.invalid",
      status: "active",
    });
    const domain = await models.Domain.create({
      ...client,
      name: "Test",
      domain_name: "example.invalid",
      access: 1,
      default_locale: "en",
    });
    await domain.addDomainUser(user);
    assert.ok(await domain.hasDomainUser(user.id));
    const community = await models.Community.create({
      ...client,
      name: "Test",
      hostname: "test",
      domain_id: domain.id,
      access: 1,
      user_id: user.id,
    });
    const group = await models.Group.create({
      community_id: community.id,
      user_id: user.id,
      name: "Test",
      access: 1,
    });
    await group.addGroupAdmin(user);
    assert.ok(await group.hasGroupAdmin(user.id));

    const category = await models.Category.create({
      name: "Test",
      description: "Test",
      group_id: group.id,
    });
    const image = await models.Image.create({
      ...client,
      name: "Icon",
      user_id: user.id,
    });
    await new Promise<void>((resolve, reject) =>
      category.setupImages(
        { uploadedIconImageId: image.id, uploadedHeaderImageId: image.id },
        (error) => (error ? reject(error) : resolve()),
      ),
    );
    assert.deepEqual(
      (await category.getCategoryIconImages()).map((record) => record.id),
      [image.id],
    );
    assert.deepEqual(
      (await category.getCategoryHeaderImages()).map((record) => record.id),
      [image.id],
    );

    await ctx.test(
      "simultaneous first contributions add one membership per group, community and domain",
      async () => {
        const voter = await models.User.create({
          name: "First voter",
          status: "active",
        });
        const scope = await models.Domain.create({
          ...client,
          name: "Joining",
          domain_name: "joining.invalid",
          default_locale: "en",
          access: 0,
        });
        const collection = await models.Community.create({
          ...client,
          name: "Joining",
          hostname: "joining",
          access: 0,
          domain_id: scope.id,
        });
        const groups = await Promise.all(
          ["First", "Second"].map((name) =>
            models.Group.create({
              name,
              access: 0,
              community_id: collection.id,
            }),
          ),
        );
        const join = (groupId: number, transaction?: Transaction) =>
          completed((done) =>
            models.Group.addUserToGroupIfNeeded(
              groupId,
              { user: { id: voter.id }, ypDomain: scope },
              done,
              transaction,
            ),
          );
        await assert.rejects(
          sequelize.transaction(async (transaction) => {
            await join(groups[0].id, transaction);
            throw new Error("roll back first contribution");
          }),
          /roll back first contribution/,
        );
        assert.equal(await groups[0].hasGroupUser(voter), false);
        assert.equal(await collection.hasCommunityUser(voter), false);
        assert.equal(await scope.hasDomainUser(voter), false);
        const results = await Promise.allSettled(
          groups.flatMap(({ id }) => [join(id), join(id)]),
        );
        for (const result of results)
          if (result.status === "rejected") throw result.reason;
        for (const row of [...groups, collection, scope]) {
          assert.equal((await row.reload()).counter_users, 1);
        }
        for (const group of groups) assert.ok(await group.hasGroupUser(voter));
        assert.ok(await collection.hasCommunityUser(voter));
        assert.ok(await scope.hasDomainUser(voter));
      },
    );
    await ctx.test(
      "memberships are idempotent and media is scoped to the owner",
      async () => {
        const request = {
          user: { id: user.id },
          ypDomain: domain,
          body: {},
        } as YpRequest;
        for (let attempt = 0; attempt < 2; attempt++) {
          await new Promise<void>((resolve, reject) =>
            models.Group.addUserToGroupIfNeeded(group.id, request, (err) =>
              err ? reject(err) : resolve(),
            ),
          );
        }
        assert.ok(await group.hasGroupUser(user.id));
        assert.ok(await community.hasCommunityUser(user.id));
        await group.reload();
        await community.reload();
        assert.equal(group.counter_users, 1);
        assert.equal(community.counter_users, 1);
        const other = await models.User.create({
          name: "Other",
          status: "active",
        });
        const otherImage = await models.Image.create({
          ...client,
          name: "Other image",
          user_id: other.id,
        });
        request.body.staticHtml = JSON.stringify({
          media: [
            { id: image.id, type: "image" },
            { id: otherImage.id, type: "image" },
          ],
        });
        await new Promise<void>((resolve, reject) =>
          group.setupImages(request, group.id, (err) =>
            err ? reject(err) : resolve(),
          ),
        );
        assert.ok(await group.hasGroupHtmlImage(image));
        assert.equal(await group.hasGroupHtmlImage(otherImage), false);
      },
    );

    await ctx.test(
      "sign-in and per-domain electronic identity registration",
      async () => {
        const request = { ypDomain: domain } as YpRequest;
        user.createPasswordHash("test-only-phrase");
        await user.save();
        const signedIn = await new Promise<number | undefined>(
          (resolve, reject) =>
            models.User.localCallback(
              request,
              user.email!,
              "test-only-phrase",
              (error, account) => {
                if (error) reject(error);
                else resolve(account ? account.id : undefined);
              },
            ),
        );
        assert.equal(signedIn, user.id);

        const profile = { UserSSN: "synthetic-identity", Name: "Sample" };
        const register = () =>
          new Promise<number | undefined>((resolve, reject) =>
            models.User.serializeSamlUser(
              profile,
              request,
              (error, account) => {
                if (error) reject(error);
                else resolve(account?.id);
              },
            ),
          );
        domain.configuration = {
          doNotCreateElectronicIdUsersAutomatically: true,
        };
        await assert.rejects(register(), (err) => err === "customError");
        domain.configuration = {};
        const registered = await register();
        assert.ok(registered);
        domain.configuration = {
          doNotCreateElectronicIdUsersAutomatically: true,
        };
        assert.equal(await register(), registered);
        domain.configuration = { forceSecureSamlEmployeeLogin: true };
        await assert.rejects(
          new Promise<void>((resolve, reject) => {
            models.User.serializeSamlUser(
              { "urn:mynj:userCode": "sample" },
              request,
              (error) => (error ? reject(error) : resolve()),
            );
          }),
          (err) => err === "customError",
        );
      },
    );

    const organization = await models.Organization.create({
      ...client,
      name: "Test",
      access: 1,
      user_id: user.id,
      community_id: community.id,
    });
    await new Promise<void>((resolve, reject) =>
      organization.setupImages({ uploadedLogoImageId: image.id }, (error) =>
        error ? reject(error) : resolve(),
      ),
    );
    assert.deepEqual(
      (await organization.getOrgLogoImgs()).map((record) => record.id),
      [image.id],
    );

    const { default: applicationQueue } =
      await import("../src/services/workers/queue.cjs");
    ctx.after(() => applicationQueue.close());
    const deliveries: string[] = [];
    const jobs: QueuedJob[] = [];
    const record = (
      name: string,
      data: unknown,
      priority?: string,
      options?: unknown,
    ) => {
      deliveries.push(name);
      jobs.push({ name, data, priority, options });
    };
    ctx.mock.method(applicationQueue, "add", record);
    const enqueueJob = applicationQueue.enqueue.bind(applicationQueue);
    const enqueue = ctx.mock.method(
      applicationQueue,
      "enqueue",
      async (...args: Parameters<typeof enqueueJob>) => {
        const [name, data, priority, options] = args;
        if (!options?.jobId?.startsWith("approval-"))
          return enqueueJob(...args);
        record(
          name,
          data,
          typeof priority === "string" ? priority : priority?.priority,
          options,
        );
      },
    );
    await user.addOrganizationUser(organization);
    await community.addCommunityAdmin(user);
    const activity: AcActivity = await models.AcActivity.create({
      user_id: user.id,
      community_id: community.id,
      group_id: group.id,
      domain_id: domain.id,
      access: models.AcActivity.ACCESS_GROUP,
      status: "active",
      type: "activity.report.content",
    });
    activity.User = user;
    await new Promise<void>((resolve, reject) =>
      models.AcActivity.setOrganizationUsersForActivities(
        [activity],
        (error) => (error ? reject(error) : resolve()),
      ),
    );
    assert.equal(
      activity.User.OrganizationUsers?.[0]?.OrgLogoImgs?.[0]?.id,
      image.id,
    );
    await new Promise<void>((resolve, reject) =>
      models.AcNotification.createReportNotifications(
        user,
        activity,
        (error) => (error ? reject(error) : resolve()),
      ),
    );
    assert.deepEqual(deliveries, ["process-notification-delivery"]);
    const [notification] = await models.AcNotification.findAll();
    assert.equal(notification.user_id, user.id);
    assert.ok(await notification.hasAcActivity(activity.id));

    await ctx.test(
      "a failed first revision leaves no comment, news story or queued work",
      async () => {
        const { completed } = await import("../src/utils/callback.js");
        const request = {
          user: { id: user.id, email: user.email },
          ypDomain: domain,
          clientIp: client.ip_address,
          useragent: { source: client.user_agent },
          body: {},
        } as YpRequest;
        const parent = await models.Point.create({
          ...client,
          user_id: user.id,
          group_id: group.id,
          content: "Parent point",
          value: 1,
          status: "published",
        });
        const points = await models.Point.unscoped().count();
        const revisions = await models.PointRevision.unscoped().count();
        const pending = jobs.length;
        models.PointRevision.addHook("afterCreate", "failRevision", () => {
          throw new Error("Cannot persist revision");
        });
        try {
          await assert.rejects(
            completed((done) =>
              models.Point.createComment(
                request,
                { parent_point_id: parent.id, comment: { content: "Reply" } },
                done,
              ),
            ),
            /Cannot persist revision/,
          );
          await assert.rejects(
            completed((done) =>
              models.Point.createNewsStory(
                request,
                { group_id: group.id, point: { content: "Update" } },
                (error) => done(error),
              ),
            ),
            /Cannot persist revision/,
          );
        } finally {
          models.PointRevision.removeHook("afterCreate", "failRevision");
        }
        assert.equal(jobs.length, pending);
        assert.equal(await models.Point.unscoped().count(), points);
        assert.equal(await models.PointRevision.unscoped().count(), revisions);
        await parent.destroy();
      },
    );

    await ctx.test(
      "post creation links both revisions and search, comments, reports and attachments round-trip",
      async () => {
        const waitFor = (start: (done: (error?: unknown) => void) => void) =>
          new Promise<void>((resolve, reject) =>
            start((error) => (error ? reject(error) : resolve())),
          );
        const request = {
          user: { id: user.id, email: user.email },
          ypDomain: domain,
          clientIp: client.ip_address,
          useragent: { source: client.user_agent },
          body: {
            pointFor: "An initial point",
            pointBaseId: "browser",
            pointConf: "0.9",
            userLocale: "en",
          },
        } as YpRequest;
        const post = await models.Post.create({
          ...client,
          group_id: group.id,
          user_id: user.id,
          content_type: models.Post.CONTENT_IDEA,
          name: "Botanical garden",
          description: "Community garden",
          status: "published",
        });
        deliveries.length = 0;
        await waitFor((done) =>
          post.setupAfterSave(request, {} as import("express").Response, done),
        );
        assert.deepEqual(deliveries, [
          "process-moderation",
          "process-similarities",
        ]);
        assert.equal((await post.getPostRevisions())[0]?.name, post.name);
        assert.equal((await post.reload()).counter_points, 1);
        const [point] = await post.getPoints();
        assert.equal(
          (await point.getPointRevisions())[0]?.content,
          request.body.pointFor,
        );
        assert.equal(point.data?.browserFingerprintConfidence, 0.9);
        assert.equal((await group.reload()).counter_points, 1);
        await models.Post.addFullTextIndex();
        await models.Post.addFullTextIndex();
        assert.deepEqual(
          (await models.Post.search("botan gard", group.id)).map(
            (row) => row.id,
          ),
          [post.id],
        );
        assert.deepEqual(await models.Post.search("garden", group.id + 1), []);
        const video = await models.Video.create({
          ...client,
          user_id: user.id,
          viewable: true,
        });
        await post.addPostVideo(video);
        await point.addPointVideo(video);
        await waitFor((done) => models.Post.setVideosForPosts([post], done));
        await waitFor((done) => models.Point.setVideosForPoints([point], done));
        assert.deepEqual(
          attachedVideos(post, "PostVideos")?.map((v) => v.id),
          [video.id],
        );
        const videos = attachedVideos(point, "PointVideos");
        assert.deepEqual(
          videos?.map((v) => v.id),
          [video.id],
        );
        assert.ok("PointVideos" in point);
        assert.equal(point.PointVideos, videos);
        deliveries.length = 0;
        await waitFor((done) =>
          models.Point.createComment(
            request,
            {
              parent_point_id: String(point.id),
              comment: { content: "Reply" },
            },
            done,
          ),
        );
        assert.deepEqual(deliveries, ["process-moderation", "delayed-job"]);
        const reply = await models.Point.findOne({
          where: { parent_point_id: point.id },
        });
        assert.equal(reply?.post_id, post.id);
        assert.equal(reply?.community_id, community.id);
        assert.equal(reply?.domain_id, domain.id);
        assert.equal((await reply.getPointRevisions())[0].content, "Reply");
        deliveries.length = 0;
        await waitFor((done) =>
          models.Point.createNewsStory(
            request,
            {
              group_id: group.id,
              point: { content: "Notice" },
              subType: "bulkOperation",
            },
            done,
          ),
        );
        assert.deepEqual(deliveries, ["delayed-job"]);
        deliveries.length = 0;
        request.disableNotification = true;
        await waitFor((done) => post.report(request, "user", done));
        await waitFor((done) => post.report(request, "fromUser", done));
        await waitFor((done) => point.report(request, "user", post, done));
        assert.deepEqual(deliveries, [
          "process-moderation",
          "process-moderation",
        ]);
        assert.equal((await post.reload()).counter_flags, 2);
        assert.equal(post.data?.moderation?.lastReportedBy?.length, 2);
      },
    );

    await ctx.test(
      "media completion verifies ownership and removal detaches the requested group relation",
      async () => {
        const metadata = {
          fileKey: "sample.mp4",
          endPoint: "example.invalid",
          publicBucket: "media",
          thumbnailBucket: "thumbs",
        };
        const video = await models.Video.create({
          ...client,
          meta: metadata,
          user_id: user.id,
        });
        const audio = await models.Audio.create({
          ...client,
          meta: metadata,
          user_id: user.id,
        });
        const point = await models.Point.create({
          ...client,
          user_id: user.id,
          group_id: group.id,
          content: "Audio comment",
          status: "published",
          value: 0,
        });
        const request = {
          user: { id: user.id + 1 },
          body: {},
          params: { groupId: String(group.id), videoId: String(video.id) },
          query: { htmlVideo: "1" },
        } as unknown as YpRequest;
        const statuses: number[] = [];
        const response = {
          sendStatus: (code: number) => statuses.push(code),
        } as unknown as import("express").Response;
        const attach = () =>
          new Promise<void>((resolve, reject) =>
            models.Audio.completeUploadAndAddToPoint(
              request,
              response,
              { audioId: audio.id, pointId: point.id },
              (error) => (error ? reject(error) : resolve()),
            ),
          );
        await assert.rejects(attach());
        assert.equal((await audio.reload()).listenable, false);
        request.user = { id: user.id };
        await attach();
        assert.equal((await audio.reload()).listenable, true);
        assert.equal((await point.getPointAudios())[0]?.id, audio.id);
        await new Promise<void>((resolve, reject) =>
          models.Video.setupThumbnailsAfterTranscoding(
            video,
            20,
            request,
            (error) => (error ? reject(error) : resolve()),
          ),
        );
        assert.equal((await video.getVideoImages()).length, 2);
        assert.match(models.Video.getThumbnailUrl(video, 2), /-00002\.png$/);
        await group.addGroupHtmlVideo(video);
        await models.Video.removeVideoFromCollection(request, response, {
          groupId: group.id,
          videoId: video.id,
        });
        assert.deepEqual(statuses, [200]);
        assert.equal(await models.Video.findByPk(video.id), null);
        assert.equal(
          (await models.Video.unscoped().findByPk(video.id))?.deleted,
          true,
        );
        assert.equal(
          await group.hasGroupHtmlVideo(video, { scope: false }),
          false,
        );
      },
    );

    await ctx.test(
      "translation lookups hit legacy cache keys and keep the order of survey options",
      async (t) => {
        const cache = models.AcTranslationCache;
        const post = await models.Post.create({
          ...client,
          group_id: group.id,
          user_id: user.id,
          content_type: 0,
          name: "Hello world",
          description: "Test",
          status: "published",
          public_data: {
            structuredAnswersJson: [
              { uniqueId: "a", value: 0 },
              { uniqueId: "b", value: false },
              { uniqueId: "c", value: "yes" },
            ],
          },
        });
        await group.update({
          configuration: {
            structuredQuestionsJson: [
              {
                text: "Options",
                type: "radios",
                radioButtons: [{ text: "Yes" }, { text: "No" }],
              },
            ],
          },
        });
        await cache.bulkCreate([
          {
            index_key: "postName-" + post.id + "-is-1202130084",
            content: "Halló",
          },
          {
            index_key: "PostAnswer-" + post.id + "-is-621457157",
            content: JSON.stringify(["0", "false", "já"]),
          },
          {
            index_key: "GroupQuestions-" + group.id + "-is-2308477695",
            content: JSON.stringify(["Valkostir", "Já", "Nei"]),
          },
        ]);
        const google = t.mock.method(cache, "getTranslationFromGoogle", () =>
          assert.fail("unexpected translation"),
        );
        const surveys = t.mock.method(
          cache,
          "getSurveyTranslationsFromGoogle",
          () => assert.fail("unexpected translation"),
        );
        const title = await new Promise((resolve, reject) =>
          cache.getTranslation(
            { query: { textType: "postName", targetLanguage: "is_IS" } },
            post,
            (err, result) => (err ? reject(err) : resolve(result)),
          ),
        );
        assert.deepEqual(title, { content: "Halló" });
        const translated = async (
          lookup: typeof cache.getSurveyAnswerTranslations,
          id: number,
        ) =>
          new Promise((resolve, reject) =>
            lookup(id, "is_IS", (err, result) =>
              err ? reject(err) : resolve(result),
            ),
          );
        assert.deepEqual(
          await translated(cache.getSurveyAnswerTranslations, post.id),
          ["0", "false", "já"],
        );
        assert.deepEqual(
          await translated(cache.getSurveyQuestionTranslations, group.id),
          ["Valkostir", "Já", "Nei"],
        );
        assert.equal(google.mock.callCount(), 0);
        assert.equal(surveys.mock.callCount(), 0);
      },
    );

    const page = { published: true, content: { en: "text" } };
    await models.Page.bulkCreate([
      { ...page, title: { en: "D" }, domain_id: domain.id },
      { ...page, title: { en: "G2" }, group_id: group.id, weight: 2 },
      { ...page, title: { en: "C" }, community_id: community.id },
      { ...page, title: { en: "G1" }, group_id: group.id, weight: 1 },
      { ...page, title: { en: "draft" }, group_id: group.id, published: false },
    ]);
    const pages = await new Promise<string[]>((resolve, reject) =>
      models.Page.getPages(
        {} as YpRequest,
        {
          group_id: group.id,
          community_id: community.id,
          domain_id: domain.id,
        },
        (error, records) =>
          error
            ? reject(error)
            : resolve((records ?? []).map((p) => p.title.en)),
      ),
    );
    assert.deepEqual(pages, ["G1", "G2", "C", "D"]);

    const job = await models.AcBackgroundJob.createJobAsync(
      { started: true },
      {},
    );
    assert.equal(job.progress, 5);
    await models.AcBackgroundJob.updateProgressAsync(job.id, 99);
    await models.AcBackgroundJob.updateDataAsync(job.id, { completed: true });
    await job.reload();
    assert.equal(job.progress, 99);
    assert.deepEqual(job.data, { completed: true });
    assert.equal(await models.AcBackgroundJob.destroyJobAsync(job.id), 1);

    const list = await models.AcList.create({
      group_id: group.id,
      user_id: user.id,
    });
    await new Promise<void>((resolve, reject) => {
      models.AcList.getList(group.id, (error, result) => {
        if (error) return reject(error);
        if (result?.[0].id !== list.id || result[1])
          return reject(new Error("Unexpected list"));
        resolve();
      });
    });
    await assert.rejects(
      new Promise<void>((resolve, reject) => {
        void models.AcList.addListUsers(
          list.id,
          { listUsersEntries: [{ sms: "test" }] },
          (error) => (error ? reject(error) : resolve()),
        );
      }),
      /ac_list_users\.sms column/,
    );
    assert.equal(await models.AcListUser.count(), 0);
    await checkStartup(ctx);
    await checkHttp(ctx, models, user, domain, community, group, jobs);
    const fixture = { ctx, db: models, user, domain, community, group, jobs };
    await checkWorkers(fixture);
    enqueue.mock.restore();
    await checkCommands(fixture);
    await checkWorkerStartup(fixture);
    await checkModelQueries(fixture);
  } finally {
    await sequelize.close();
  }
});
