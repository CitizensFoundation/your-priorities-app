import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
import { overlap } from "../workers/overlap.js";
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
    "group creation and edits require a folder in the owning community",
    async () => {
      const other = await db.Community.create({
        name: "Other community",
        hostname: "other-folders",
        access: 0,
        domain_id: domain.id,
        ip_address: "127.0.0.1",
        user_agent: "test",
      });
      const base = { access: 0, community_id: community.id, user_id: user.id };
      const child = await db.Group.create({ ...base, name: "Keep child" });
      await child.addGroupAdmin(user);
      const folder = await db.Group.create({
        ...base,
        is_group_folder: true,
        name: "Valid folder",
      });
      const foreign = await db.Group.create({
        ...base,
        is_group_folder: true,
        name: "Foreign folder",
        community_id: other.id,
      });
      await folder.addGroupAdmin(user);
      const nested = await db.Group.create({
        ...base,
        name: "Descendant",
        is_group_folder: true,
        in_group_folder_id: folder.id,
      });
      const start = jobs.length;
      const cycle = await request("/groups/" + folder.id, "PUT", {
        name: folder.name,
        public: true,
        moveGroupTo: nested.id + " - Descendant",
      });
      assert.equal(cycle.status, 400);
      assert.equal((await folder.reload()).in_group_folder_id, null);
      for (const parent of [group, foreign, child]) {
        const name = "Rejected child " + parent.id;
        const create = await request("/groups/" + community.id, "POST", {
          name,
          public: true,
          in_group_folder_id: parent.id,
        });
        assert.equal(create.status, 400);
        assert.equal(await db.Group.count({ where: { name } }), 0);
        const edit = await request("/groups/" + child.id, "PUT", {
          name,
          public: true,
          moveGroupTo: parent.id + " - " + parent.name,
        });
        assert.equal(edit.status, 400);
        assert.equal((await child.reload()).name, "Keep child");
        assert.equal(child.in_group_folder_id, null);
      }
      assert.equal(jobs.length, start);
      const valid = await request("/groups/" + child.id, "PUT", {
        name: child.name,
        public: true,
        moveGroupTo: folder.id,
      });
      assert.equal(valid.status, 200);
      assert.equal((await child.reload()).in_group_folder_id, folder.id);
      const invalid = await request("/groups/" + child.id, "PUT", {
        name: child.name,
        public: true,
        moveGroupTo: "1.5 - Invalid",
      });
      assert.equal(invalid.status, 400);
      assert.equal((await child.reload()).in_group_folder_id, folder.id);
      const detach = await request("/groups/" + child.id, "PUT", {
        name: child.name,
        public: true,
        moveGroupTo: "C" + community.id + " - Community",
      });
      assert.equal(detach.status, 200);
      assert.equal((await child.reload()).in_group_folder_id, null);
      const create = await request("/groups/" + community.id, "POST", {
        name: "Nested group",
        public: true,
        in_group_folder_id: folder.id,
      });
      assert.equal(create.status, 200);
      assert.equal(
        ((await create.json()) as { in_group_folder_id: number })
          .in_group_folder_id,
        folder.id,
      );
      const moving = await db.Group.create({
        ...base,
        is_group_folder: true,
        name: "Moving folder",
      });
      await overlap(
        db,
        (transaction) =>
          moving.update({ community_id: other.id }, { transaction }),
        async () => {
          const response = await request("/groups/" + community.id, "POST", {
            name: "Concurrent child",
            public: true,
            in_group_folder_id: moving.id,
          });
          assert.equal(response.status, 400);
        },
      );
      assert.equal(
        await db.Group.count({ where: { in_group_folder_id: moving.id } }),
        0,
      );
      const { copyGroup } = await import("../../src/utils/copy_utils.js");
      await moving.update({ community_id: community.id });
      await overlap(
        db,
        (transaction) =>
          moving.update({ community_id: other.id }, { transaction }),
        () =>
          assert.rejects(
            copyGroup(child.id, community, domain.id, {
              setInGroupFolderId: moving.id,
            }),
            /outside target/,
          ),
      );
      assert.equal(
        await db.Group.count({ where: { in_group_folder_id: moving.id } }),
        0,
      );
    },
  );
  for (const subtree of [false, true]) {
    await ctx.test(
      "moving and detaching a populated " +
        (subtree ? "folder" : "group") +
        " refreshes both paths",
      async () => {
        const base = {
          access: 0,
          community_id: community.id,
          user_id: user.id,
        };
        const counts = (posts: number, points: number, users: number) => ({
          counter_posts: posts,
          counter_points: points,
          counter_users: users,
        });
        const folder = { ...base, is_group_folder: true };
        const root = await db.Group.create({
          ...folder,
          name: "Common root",
          ...counts(9, 12, 3),
        });
        const branch = { ...folder, in_group_folder_id: root.id };
        const left = await db.Group.create({
          ...branch,
          name: "Old branch",
          ...counts(6, 8, 2),
        });
        const right = await db.Group.create({
          ...branch,
          name: "New branch",
          ...counts(3, 4, 2),
        });
        const member = await db.User.create({
          name: "Moving member",
          status: "active",
        });
        const peer = await db.User.create({
          name: "Neighbor",
          status: "active",
        });
        const oldGroup = await db.Group.create({
          ...base,
          name: "Stays left",
          in_group_folder_id: left.id,
          ...counts(1, 2, 1),
        });
        const sibling = await db.Group.create({
          ...base,
          name: "Stays right",
          in_group_folder_id: right.id,
          ...counts(3, 4, 2),
        });
        await oldGroup.addGroupUser(user);
        await sibling.addGroupUsers([user, peer]);
        const moving = await db.Group.create({
          ...base,
          name: "Moving",
          is_group_folder: subtree,
          in_group_folder_id: left.id,
          ...counts(5, 6, 2),
        });
        const leaf = subtree
          ? await db.Group.create({
              ...base,
              name: "Nested leaf",
              in_group_folder_id: moving.id,
              ...counts(5, 6, 2),
            })
          : moving;
        await leaf.addGroupUsers([user, member]);
        await moving.addGroupAdmin(user);
        const move = (moveGroupTo: number | string) =>
          request("/groups/" + moving.id, "PUT", {
            name: moving.name,
            public: true,
            moveGroupTo,
          });
        const check = async (
          row: typeof root,
          posts: number,
          points: number,
          users: number,
        ) =>
          assert.partialDeepStrictEqual(
            (await row.reload()).toJSON(),
            counts(posts, points, users),
            row.name,
          );
        const hook = "fail-reparent-recount";
        const start = jobs.length;
        db.Group.addHook("beforeUpdate", hook, (row) => {
          if (row.id === right.id)
            throw new Error("Destination recount failed");
        });
        try {
          assert.equal((await move(right.id)).status, 500);
        } finally {
          db.Group.removeHook("beforeUpdate", hook);
        }
        assert.equal(jobs.length, start);
        assert.equal((await moving.reload()).in_group_folder_id, left.id);
        await check(left, 6, 8, 2);
        await check(right, 3, 4, 2);
        assert.equal((await move(right.id)).status, 200);
        assert.equal((await moving.reload()).in_group_folder_id, right.id);
        await check(left, 1, 2, 1);
        await check(right, 8, 10, 3);
        await check(root, 9, 12, 3);
        assert.equal((await move("C" + community.id + " - Root")).status, 200);
        assert.equal((await moving.reload()).in_group_folder_id, null);
        await check(left, 1, 2, 1);
        await check(right, 3, 4, 2);
        await check(root, 4, 6, 2);
        await check(moving, 5, 6, 2);
        // The request sees a root-level group while a preceding move is
        // uncommitted. Its true old branch becomes known under the row lock.
        await overlap(
          db,
          async (transaction) => {
            await moving.update(
              { in_group_folder_id: left.id },
              { transaction },
            );
            await left.update(counts(6, 8, 2), { transaction });
            await root.update(counts(9, 12, 3), { transaction });
          },
          async () => {
            assert.equal((await move(right.id)).status, 200);
          },
        );
        assert.equal((await moving.reload()).in_group_folder_id, right.id);
        await check(left, 1, 2, 1);
        await check(right, 8, 10, 3);
        await check(root, 9, 12, 3);
      },
    );
  }
  await ctx.test(
    "folder assignments include the full incoming subtree in the 100-level limit",
    async () => {
      const owner = await db.Community.create({
        name: "Folder depth",
        hostname: "depth-limit",
        domain_id: domain.id,
        user_id: user.id,
        access: 0,
        ip_address: "127.0.0.1",
        user_agent: "test",
      });
      await owner.addCommunityAdmin(user);
      const base = {
        access: 0,
        community_id: owner.id,
        user_id: user.id,
        is_group_folder: true,
      };
      const path: number[] = [];
      await db.sequelize.transaction(async (transaction) => {
        for (let depth = 1; depth <= 100; depth++) {
          const folder = await db.Group.create(
            {
              ...base,
              name: "Level " + depth,
              in_group_folder_id: path.at(-1) ?? null,
            },
            { transaction },
          );
          path.push(folder.id);
        }
      });
      const root = await db.Group.create({ ...base, name: "Two levels" });
      await root.addGroupAdmin(user);
      const create = (folder: boolean) =>
        request("/groups/" + owner.id, "POST", {
          name: folder ? "Level 101" : "Below 100",
          public: true,
          in_group_folder_id: path[99],
          is_group_folder: String(folder),
        });
      const move = (id: number) =>
        request("/groups/" + root.id, "PUT", {
          name: root.name,
          public: true,
          moveGroupTo: id,
        });
      const start = jobs.length;
      assert.equal((await create(true)).status, 400);
      assert.equal(await db.Group.count({ where: { name: "Level 101" } }), 0);
      // The attached tree gains a second level while the move waits.
      // Measuring it before locking the root would accept level 101.
      await overlap(
        db,
        (transaction) =>
          db.Group.findByPk(root.id, {
            transaction,
            lock: transaction.LOCK.SHARE,
          }),
        async () => {
          assert.equal((await move(path[98])).status, 400);
        },
        (transaction) =>
          db.Group.create(
            {
              ...base,
              name: "Second level",
              in_group_folder_id: root.id,
            },
            { transaction },
          ),
      );
      assert.equal((await root.reload()).in_group_folder_id, null);
      const { copyGroup } = await import("../../src/utils/copy_utils.js");
      await assert.rejects(
        copyGroup(root.id, owner, domain.id, {
          setInGroupFolderId: path[98],
        }),
        /100 levels/,
      );
      assert.equal(await db.Group.count({ where: { name: root.name } }), 1);
      assert.equal(jobs.length, start);
      assert.equal((await create(false)).status, 200);
      assert.equal((await move(path[97])).status, 200);
      assert.equal((await root.reload()).in_group_folder_id, path[97]);
    },
  );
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
