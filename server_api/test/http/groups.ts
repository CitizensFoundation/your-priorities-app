import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
export async function checkGroups({
  ctx,
  db,
  user,
  domain,
  community,
  group,
  request,
  jobs,
  redisClient,
}: HttpFixture) {
  await ctx.test(
    "group report progress is scoped to the owner, group and report kind",
    async () => {
      const path = "/groups/" + group.id + "/";
      for (const extension of ["xls", "docx"]) {
        const response = await request(
          path + extension + "/start_report_creation",
          "PUT",
          {},
        );
        assert.equal(response.status, 200);
        const { jobId } = (await response.json()) as { jobId: number };
        const progress = path + jobId + "/report_creation_progress";
        assert.equal((await request(progress)).status, 200);
        assert.equal(
          (
            await request(
              "/allOurIdeas/" +
                group.id +
                "/" +
                jobId +
                "/report_creation_progress",
            )
          ).status,
          403,
        );
        const job = await db.AcBackgroundJob.findByPk(jobId, {
          rejectOnEmpty: true,
        });
        const meta = job.internal_data;
        for (const changes of [
          { groupId: group.id + 1 },
          { userId: user.id + 1 },
          { reportType: "start-aoi-xls-report-generation" },
        ]) {
          await job.update({ internal_data: { ...meta, ...changes } });
          assert.equal((await request(progress)).status, 403);
        }
      }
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

  await ctx.test(
    "concurrent first access shares a single campaign list with the administrator as owner",
    async () => {
      const target = await db.Group.create({
        name: "New list",
        community_id: community.id,
        access: 0,
      });
      await target.addGroupAdmin(user);
      const path = "/groups/" + target.id + "/getList";
      const rows = await Promise.all(
        [1, 2, 3].map(async () => {
          const response = await request(path);
          assert.equal(response.status, 200);
          return (await response.json()) as [
            { id: number; user_id: number; group_id: number },
            boolean,
          ];
        }),
      );
      assert.equal(rows.filter(([, created]) => created).length, 1);
      const [list] = rows[0];
      for (const [row] of rows) {
        assert.equal(row.id, list.id);
        assert.equal(row.group_id, target.id);
        assert.equal(row.user_id, user.id);
      }
      assert.equal(
        await db.AcList.count({ where: { group_id: target.id } }),
        1,
      );
      const input = { listUsersEntries: [] };
      assert.equal(
        (
          await request(
            "/groups/" + group.id + "/" + list.id + "/addListUsers",
            "PUT",
            input,
          )
        ).status,
        404,
      );
      assert.equal(
        (
          await request(
            "/groups/" + target.id + "/" + list.id + "/addListUsers",
            "PUT",
            input,
          )
        ).status,
        200,
      );
    },
  );
  await ctx.test(
    "group campaign lists and tracking use the same campaign and recipient",
    async () => {
      const base = `/groups/${group.id}`;
      const response = await request(base + "/getList");
      assert.equal(response.status, 200);
      const [list, created] = (await response.json()) as [
        { id: number },
        boolean,
      ];
      assert.equal(created, false);
      const recipient = await db.AcListUser.create({
        ac_list_id: list.id,
        user_id: user.id,
      });
      const campaign = await db.AcCampaign.create({
        ac_list_id: list.id,
        user_id: user.id,
      });
      const campaigns = await request(base + "/getCampaigns");
      assert.partialDeepStrictEqual(await campaigns.json(), [
        { id: campaign.id },
      ]);
      const recipients = await request(base + `/${list.id}/getListUsers`);
      assert.partialDeepStrictEqual(await recipients.json(), [
        { id: recipient.id },
      ]);
      for (const name of ["marketingTrackingOpen", "triggerTrackingGoal"]) {
        assert.equal(
          (
            await request(base + "/" + name, "POST", {
              originalQueryParameters: { yc: campaign.id, yu: recipient.id },
            })
          ).status,
          200,
        );
      }
      for (const item of [campaign, recipient]) {
        await item.reload();
        assert.partialDeepStrictEqual(item.data, {
          openCount: 1,
          completeCount: 1,
        });
      }
    },
  );
}
