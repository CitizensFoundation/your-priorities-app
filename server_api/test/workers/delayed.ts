import assert from "node:assert/strict";
import type { WorkerFixture } from "./index.js";
import { completed } from "../../src/utils/callback.js";
import { deletionFixture } from "./deletion.js";
import { overlap } from "./overlap.js";
import type { YpRequest } from "../../src/httpTypes.js";

export async function checkDelayed({
  ctx,
  db,
  user,
  domain,
  community,
  group,
  jobs,
}: WorkerFixture) {
  const { default: delayed, eventName } =
    await import("../../src/services/workers/delayed_jobs.js");
  const fixture = { ctx, db, user, domain, community, group, jobs };
  const { movePost } =
    await import("../../src/services/engine/posts/movePost.js");
  const target = {
    group_id: group.id,
    community_id: community.id,
    domain_id: domain.id,
  };
  for (const kind of ["comment", "news"]) {
    await ctx.test(
      kind + " creation rechecks the parent after a move commits",
      async () => {
        const source = await deletionFixture(fixture, "waiting-" + kind);
        const req = {
          user: { id: user.id, email: user.email },
          ypDomain: source.domain,
          clientIp: source.client.ip_address,
          useragent: { source: source.client.user_agent },
          body: {},
        } as YpRequest;
        const before = jobs.length;
        await overlap(
          db,
          async (transaction) => {
            await db.Post.findByPk(source.post.id, {
              transaction,
              lock: transaction.LOCK.UPDATE,
            });
            await movePost(source.post, target, transaction);
          },
          () =>
            assert.rejects(
              completed((done) =>
                kind === "comment"
                  ? db.Point.createComment(
                      req,
                      {
                        parent_point_id: source.point.id,
                        comment: { content: "Stale reply" },
                      },
                      done,
                    )
                  : db.Point.createNewsStory(
                      req,
                      {
                        group_id: source.group.id,
                        post_id: source.post.id,
                        point: { content: "Stale story" },
                      },
                      (error) => done(error),
                    ),
              ),
              { name: "SequelizeEmptyResultError" },
            ),
        );
        assert.equal(
          await db.Point.count({ where: { post_id: source.post.id } }),
          1,
        );
        assert.equal(jobs.length, before);
      },
    );
  }
  for (const moving of ["group", "community"] as const) {
    for (const standalone of [false, true]) {
      await ctx.test(
        "delayed " +
          (standalone ? "standalone news" : "post activity") +
          " waits for the " +
          moving +
          " to finish moving",
        async () => {
          const source = await deletionFixture(
            fixture,
            "delayed-" + moving + "-" + standalone,
          );
          const story = standalone
            ? await db.Point.create({
                ...source.client,
                user_id: user.id,
                group_id: source.group.id,
                community_id: source.community.id,
                domain_id: source.domain.id,
                value: 0,
                content: "Latest",
                status: "published",
                content_type: db.Point.CONTENT_NEWS_STORY,
              })
            : undefined;
          const workData = {
            type: story ? "activity.point.newsStory.new" : "activity.post.new",
            userId: user.id,
            ...(story ? { pointId: story.id } : { postId: source.post.id }),
            groupId: source.group.id,
            communityId: source.community.id,
            domainId: source.domain.id,
          };
          await overlap(
            db,
            async (transaction) => {
              // Change the parent while these IDs are still queued. A plain
              // read would see the committed, old ancestry.
              if (moving === "group")
                await source.group.update(
                  { community_id: community.id },
                  { transaction },
                );
              else
                await source.community.update(
                  { domain_id: domain.id },
                  { transaction },
                );
            },
            () =>
              completed((done) =>
                delayed.process(
                  { type: "create-priority-activity", workData },
                  done,
                ),
              ),
          );
          const row = await db.AcActivity.findOne({
            where: { type: workData.type, group_id: source.group.id },
            rejectOnEmpty: true,
          });
          const communityId =
            moving === "group" ? community.id : source.community.id;
          assert.partialDeepStrictEqual(row.toJSON(), {
            domain_id: domain.id,
            community_id: communityId,
            object: {
              groupId: source.group.id,
              communityId,
              domainId: domain.id,
            },
          });
        },
      );
    }
  }
  await ctx.test(
    "a shared-group story follows its own community to a new domain before dispatch",
    async () => {
      const { moveCommunityToDomain } =
        await import("../../src/scripts/moveCommunityToDomain.js");
      const { hiddenPointGroup } =
        await import("../../src/services/engine/notifications/deliveryFilter.js");
      const source = await deletionFixture(fixture, "queued-community-story");
      const [shared] = await db.Group.findOrCreate({
        where: { name: hiddenPointGroup },
        defaults: { name: hiddenPointGroup, access: 0 },
      });
      const point = await db.Point.create({
        ...source.client,
        user_id: user.id,
        group_id: shared.id,
        community_id: source.community.id,
        domain_id: source.domain.id,
        value: 0,
        content: "Shared news",
        status: "published",
        content_type: db.Point.CONTENT_NEWS_STORY,
      });
      const workData = {
        type: "activity.point.newsStory.new",
        userId: user.id,
        pointId: point.id,
        groupId: shared.id,
        communityId: source.community.id,
        domainId: source.domain.id,
      };
      await moveCommunityToDomain(db, [
        String(source.community.id),
        String(domain.id),
      ]);
      await completed((done) =>
        delayed.process({ type: "create-priority-activity", workData }, done),
      );
      const row = await db.AcActivity.findOne({
        where: { point_id: point.id },
        rejectOnEmpty: true,
      });
      assert.equal(row.domain_id, domain.id);
      assert.equal(row.community_id, source.community.id);
      assert.equal(row.group_id, shared.id);
    },
  );
  const privateGroup = await db.Group.create({
    name: "Private destination",
    community_id: community.id,
    user_id: user.id,
    access: db.Group.ACCESS_SECRET,
  });
  const privateTarget = { ...target, group_id: privateGroup.id };
  await ctx.test(
    "delayed replies validate the point after locking the moved post",
    async () => {
      const source = await deletionFixture(fixture, "delayed-deleted-reply");
      const other = await deletionFixture(fixture, "delayed-other-reply");
      const workData = {
        type: "activity.point.comment.new",
        userId: user.id,
        postId: String(source.post.id),
        groupId: source.group.id,
        communityId: source.community.id,
        domainId: source.domain.id,
      };
      const run = (pointId: number) =>
        completed((done) =>
          delayed.process(
            {
              type: "create-priority-activity",
              workData: { ...workData, pointId: String(pointId) },
            },
            done,
          ),
        );
      await source.point.update({ deleted: true });
      await db.sequelize.transaction((transaction) =>
        movePost(source.post, privateTarget, transaction),
      );
      assert.equal(
        (await db.Point.unscoped().findByPk(source.point.id))?.group_id,
        source.group.id,
      );
      const before = jobs.length;
      await run(source.point.id);
      assert.equal(
        await db.AcActivity.count({
          where: { type: workData.type, post_id: source.post.id },
        }),
        0,
      );
      await other.point.update({ group_id: privateGroup.id });
      await run(other.point.id);
      assert.equal(
        await db.AcActivity.count({
          where: { type: workData.type, post_id: source.post.id },
        }),
        0,
      );
      assert.equal(jobs.length, before);
    },
  );
  await ctx.test(
    "a delayed activity waits for a concurrent reply deletion before inserting",
    async () => {
      const source = await deletionFixture(fixture, "delayed-removing-reply");
      const before = jobs.length;
      const workData = {
        type: "activity.point.comment.new",
        userId: user.id,
        postId: source.post.id,
        pointId: source.point.id,
      };
      await overlap(
        db,
        (transaction) =>
          source.point.update({ deleted: true }, { transaction }),
        () =>
          completed((done) =>
            delayed.process(
              { type: "create-priority-activity", workData },
              done,
            ),
          ),
        async (transaction) => {
          assert.equal(
            await db.Post.findByPk(source.post.id, {
              transaction,
              lock: transaction.LOCK.UPDATE,
              skipLocked: true,
            }),
            null,
          );
        },
      );
      assert.equal(jobs.length, before);
      assert.equal(
        await db.AcActivity.count({
          where: { type: workData.type, point_id: source.point.id },
        }),
        0,
      );
    },
  );
  for (const type of [
    "activity.point.new",
    "activity.point.comment.new",
    "activity.point.newsStory.new",
    "activity.point.helpful.new",
    "activity.point.unhelpful.new",
  ]) {
    await ctx.test(
      type + " resolves authors after anonymization and keeps the actual voter",
      async () => {
        const { default: anonymize } =
          await import("../../src/services/workers/anonymizations.js");
        const source = await deletionFixture(fixture, "delayed-author-" + type);
        const standalone = type === "activity.point.newsStory.new";
        const vote = type.includes("helpful");
        const point = await db.Point.create({
          ...source.client,
          post_id: standalone ? null : source.post.id,
          group_id: source.group.id,
          user_id: source.author.id,
          status: "published",
          content: "Original",
          value: standalone ? 0 : 1,
          content_type: standalone
            ? db.Point.CONTENT_NEWS_STORY
            : db.Point.CONTENT_DEBATE,
        });
        const userId = vote ? user.id : source.author.id;
        const actor = { userId, name: vote ? "Voter" : "Former author" };
        const workData = {
          type,
          userId,
          actor,
          pointId: point.id,
          postId: point.post_id,
        };
        await completed((done) =>
          anonymize.process(
            { type: "anonymize-point-content", pointId: point.id },
            done,
          ),
        );
        const current = await point.reload();
        assert.ok(current.user_id && current.user_id !== source.author.id);
        await completed((done) =>
          delayed.process({ type: "create-priority-activity", workData }, done),
        );
        const activity = await db.AcActivity.findOne({
          where: { type, point_id: point.id },
          rejectOnEmpty: true,
        });
        assert.equal(activity.user_id, vote ? user.id : current.user_id);
        assert.deepEqual(
          activity.actor,
          vote ? actor : { userId: current.user_id },
        );
      },
    );
  }
  for (const [index, type] of [
    "activity.point.comment.new",
    "activity.post.new",
    "activity.post.status.change",
  ].entries()) {
    await ctx.test(
      type + " follows a move to a private group while the job is waiting",
      async () => {
        const source = await deletionFixture(fixture, "delayed-move-" + index);
        const workData = {
          type,
          userId: user.id,
          postId: source.post.id,
          ...(type === "activity.point.comment.new" && {
            pointId: source.point.id,
          }),
          groupId: source.group.id,
          ...(type !== "activity.post.new" && {
            communityId: source.community.id,
          }),
          domainId: source.domain.id,
        };
        await overlap(
          db,
          async (transaction) => {
            await db.Post.findByPk(source.post.id, {
              transaction,
              lock: transaction.LOCK.UPDATE,
            });
            await movePost(source.post, privateTarget, transaction);
          },
          () =>
            completed((done) =>
              delayed.process(
                { type: "create-priority-activity", workData },
                done,
              ),
            ),
        );
        const activity = await db.AcActivity.findOne({
          where: { post_id: source.post.id, type: workData.type },
          rejectOnEmpty: true,
        });
        assert.equal(
          await db.AcActivity.count({
            where: { post_id: source.post.id, group_id: source.group.id, type },
          }),
          0,
        );
        assert.partialDeepStrictEqual(activity.toJSON(), {
          ...privateTarget,
          user_id: type === "activity.post.new" ? source.post.user_id : user.id,
          object: {
            groupId: privateGroup.id,
            communityId: community.id,
            domainId: domain.id,
          },
        });
      },
    );
  }
  await ctx.test(
    "delayed activities infer missing parents, preserve public access and queue only saved records",
    async () => {
      const post = await db.Post.create({
        user_id: user.id,
        group_id: group.id,
        ip_address: "127.0.0.1",
        user_agent: "worker-test",
        name: "Delayed notification",
        description: "Test",
        status: "published",
        content_type: db.Post.CONTENT_IDEA,
      });
      const options = {
        type: "activity.post.created",
        userId: user.id,
        postId: String(post.id),
        domainId: domain.id,
        access: 0,
        actor: { source: "test" },
      };
      const count = jobs.length;
      await completed((done) =>
        delayed.process(
          { type: "create-priority-activity", workData: options },
          done,
        ),
      );
      const activity = await db.AcActivity.findOne({
        where: { type: options.type, post_id: post.id },
        rejectOnEmpty: true,
      });
      assert.equal(activity.community_id, community.id);
      assert.equal(activity.group_id, group.id);
      assert.equal(activity.access, 0);
      assert.deepEqual(activity.actor, { userId: user.id, source: "test" });
      assert.equal(jobs.length, count + 1);
      assert.equal(jobs[count].name, "process-activity");
      assert.equal(jobs[count].priority, "high");
      assert.equal((jobs[count].data as { id: number }).id, activity.id);
      await assert.rejects(
        completed((done) =>
          delayed.process(
            {
              type: "create-priority-activity",
              workData: { ...options, postId: 999999 },
            },
            done,
          ),
        ),
        /find post/,
      );
      assert.equal(jobs.length, count + 1);
      const workData = {
        ...options,
        groupId: String(group.id),
        body: {
          type: "scroll",
          object: "page",
          path_name: "/group/test",
          sessionId: "session",
          screen_width: 700,
        },
      };
      assert.equal(eventName(workData), "page - scroll");
      assert.equal(
        eventName({ body: { type: "pageview", object: "page" } }),
        "pageview",
      );
      assert.equal(
        eventName({ body: { ...workData.body, useTypeNameUnchanged: true } }),
        "scroll",
      );
      await completed((done) =>
        delayed.process({ type: "create-activity-from-app", workData }, done),
      );
      const clientActivity = await db.AcClientActivity.findOne({
        where: { post_id: post.id },
        rejectOnEmpty: true,
      });
      assert.equal(clientActivity.group_id, group.id);
      assert.equal(clientActivity.context?.sessionId, "session");
      assert.equal(clientActivity.context?.screenWidth, 700);
      assert.equal(jobs.length, count + 1);
    },
  );

  for (const invalid of [
    "ordinary group",
    "foreign folder",
    "foreign ancestor",
  ] as const) {
    await ctx.test(
      "content writes cannot replace totals through an invalid parent (" +
        invalid +
        ")",
      async () => {
        const { adjustContent } =
          await import("../../src/models/collectionCounters.js");
        const { group: leaf, community: owner } = await deletionFixture(
          fixture,
          "invalid-" + invalid.replace(" ", "-"),
        );
        const totals = {
          counter_posts: 17,
          counter_points: 20,
          counter_users: 8,
        };
        const parent = await db.Group.create({
          ...totals,
          name: "Invalid",
          access: 0,
          is_group_folder: invalid !== "ordinary group",
          community_id: invalid === "ordinary group" ? owner.id : community.id,
        });
        const folder =
          invalid === "foreign ancestor"
            ? await db.Group.create({
                ...totals,
                name: "Nested",
                access: 0,
                is_group_folder: true,
                community_id: owner.id,
                in_group_folder_id: parent.id,
              })
            : parent;
        await leaf.update({ in_group_folder_id: folder.id });
        const write = () =>
          assert.rejects(
            db.sequelize.transaction((transaction) =>
              adjustContent(db, [{ groupId: leaf.id, points: 1 }], transaction),
            ),
            /folder/i,
          );
        await write();
        if (invalid !== "foreign ancestor") {
          // The discovery query sees a valid path while another transaction
          // is changing its type or owner. Validate again under the lock.
          await parent.update({
            is_group_folder: true,
            community_id: owner.id,
          });
          await overlap(
            db,
            (transaction) =>
              parent.update(
                invalid === "ordinary group"
                  ? { is_group_folder: false }
                  : { community_id: community.id },
                { transaction },
              ),
            write,
          );
        }
        for (const row of [parent, folder])
          assert.partialDeepStrictEqual((await row.reload()).toJSON(), totals);
        assert.equal((await leaf.reload()).counter_points, 0);
        assert.equal((await owner.reload()).counter_points, 0);
        await leaf.update({ in_group_folder_id: null });
        if (folder !== parent)
          await folder.update({ in_group_folder_id: null });
      },
    );
  }
  await ctx.test(
    "a valid folder excludes misplaced children and their members from the aggregate",
    async () => {
      const { group: leaf, community: owner } = await deletionFixture(
        fixture,
        "folder-scope",
      );
      const parent = await db.Group.create({
        name: "Parent",
        community_id: owner.id,
        access: 0,
        is_group_folder: true,
      });
      await leaf.update({
        counter_posts: 3,
        counter_points: 5,
        in_group_folder_id: parent.id,
      });
      const misplaced = await db.Group.create({
        name: "Unrelated",
        access: 0,
        community_id: community.id,
        in_group_folder_id: parent.id,
        counter_posts: 8,
        counter_points: 9,
      });
      await leaf.addGroupUser(user);
      const extra = await db.User.create({
        name: "Elsewhere",
        status: "active",
      });
      await misplaced.addGroupUser(extra);
      await completed((done) =>
        delayed.process(
          { type: "recount-group-folder", groupId: leaf.id },
          done,
        ),
      );
      assert.partialDeepStrictEqual((await parent.reload()).toJSON(), {
        counter_posts: 3,
        counter_points: 5,
        counter_users: 1,
      });
      await misplaced.update({ in_group_folder_id: null });
    },
  );
  for (const moved of ["leaf", "folder", "ancestor"] as const) {
    await ctx.test(
      "a folder recount follows the " +
        moved +
        " reparented while waiting for its lock",
      async () => {
        const common = {
          user_id: user.id,
          community_id: community.id,
          access: 1,
        };
        const folder = (name: string, in_group_folder_id?: number) =>
          db.Group.create({
            ...common,
            name,
            is_group_folder: true,
            in_group_folder_id,
          });
        const before = await folder("Former root");
        const root = await folder("Current root");
        const destination = await folder("New parent", root.id);
        const ancestor = await folder("Ancestor", before.id);
        const parent = await folder("Folder", ancestor.id);
        const leaf = await db.Group.create({
          ...common,
          name: "Child",
          in_group_folder_id: parent.id,
          counter_posts: 3,
          counter_points: 7,
        });
        const member = await db.User.create({
          name: "Other member",
          status: "active",
        });
        await leaf.addGroupUsers([user, member]);
        const changing = { leaf, folder: parent, ancestor }[moved];
        await overlap(
          db,
          (transaction) =>
            changing.update(
              { in_group_folder_id: destination.id },
              { transaction },
            ),
          () =>
            completed((done) =>
              delayed.process(
                { type: "recount-group-folder", groupId: leaf.id },
                done,
              ),
            ),
        );
        for (const group of [destination, root]) {
          await group.reload();
          assert.equal(group.counter_posts, 3, group.name);
          assert.equal(group.counter_points, 7, group.name);
          assert.equal(group.counter_users, 2, group.name);
        }
      },
    );
  }

  await ctx.test(
    "continuous folder changes abort a recount before any partial totals are written",
    async () => {
      const common = {
        user_id: user.id,
        community_id: community.id,
        access: 0,
      };
      const root = await db.Group.create({
        ...common,
        name: "New root",
        is_group_folder: true,
      });
      const parent = await db.Group.create({
        ...common,
        name: "Unstable",
        is_group_folder: true,
        counter_posts: 18,
      });
      const leaf = await db.Group.create({
        ...common,
        name: "Child",
        in_group_folder_id: parent.id,
        counter_posts: 3,
      });
      let attempts = 0;
      const hook = "reparentAtFolderLock";
      db.Group.addHook(
        "beforeFind",
        hook,
        async ({ transaction, lock, where }) => {
          if (
            !lock ||
            !transaction ||
            !where ||
            !("id" in where) ||
            where.id !== parent.id
          )
            return;
          attempts++;
          await db.Group.update(
            { in_group_folder_id: root.id },
            { where: { id: parent.id }, transaction },
          );
        },
      );
      try {
        await assert.rejects(
          completed((done) =>
            delayed.process(
              { type: "recount-group-folder", groupId: leaf.id },
              done,
            ),
          ),
          /changing|changed/i,
        );
      } finally {
        db.Group.removeHook("beforeFind", hook);
      }
      assert.equal(attempts, 3);
      assert.equal((await parent.reload()).in_group_folder_id, null);
      assert.equal(parent.counter_posts, 18);
      assert.equal((await root.reload()).counter_posts, 0);
    },
  );
  await ctx.test(
    "folder recounts roll up totals once per level and detect cycles before writing",
    async () => {
      const common = {
        user_id: user.id,
        community_id: community.id,
        access: 1,
      };
      const top = await db.Group.create({
        ...common,
        name: "Top",
        is_group_folder: true,
      });
      const folder = await db.Group.create({
        ...common,
        name: "Parent",
        is_group_folder: true,
        in_group_folder_id: top.id,
      });
      const children = await Promise.all(
        [2, 3].map((n) =>
          db.Group.create({
            ...common,
            name: "Child " + n,
            in_group_folder_id: folder.id,
            counter_points: n * 2,
            counter_posts: n,
          }),
        ),
      );
      for (const child of children) await child.addGroupUser(user);
      // A partial recount must include the untouched branch, deduplicate the
      // shared member and respect the normal user and group scopes.
      const sibling = await db.Group.create({
        ...common,
        name: "Sibling",
        is_group_folder: true,
        in_group_folder_id: top.id,
      });
      const other = await db.Group.create({
        ...common,
        name: "Other",
        in_group_folder_id: sibling.id,
      });
      const member = await db.User.create({ name: "Member", status: "active" });
      const inactive = await db.User.create({
        name: "Inactive",
        status: "inactive",
      });
      await other.addGroupUsers([user, member, inactive]);
      const recount = () =>
        completed((done) =>
          delayed.process(
            { type: "recount-group-folder", groupId: String(children[0].id) },
            done,
          ),
        );
      await recount();
      for (const item of [folder, top]) {
        await item.reload();
        assert.equal(item.counter_posts, 5);
        assert.equal(item.counter_points, 10);
      }
      assert.equal(folder.counter_users, 1);
      assert.equal(top.counter_users, 2);
      await sibling.update({ deleted: true });
      await recount();
      assert.equal((await top.reload()).counter_users, 1);
      await top.update({ in_group_folder_id: folder.id });
      await children[0].update({ counter_posts: 20 });
      await assert.rejects(recount(), /Cycle/);
      assert.equal((await folder.reload()).counter_posts, 5);
      await top.update({ in_group_folder_id: null });
    },
  );

  await ctx.test(
    "disabled delivery records its failure and similarity jobs return without a network request",
    async () => {
      const { default: marketing } =
        await import("../../src/services/workers/marketing.js");
      const { default: similarities } =
        await import("../../src/services/workers/similarities.js");
      const list = await db.AcList.create({
        group_id: group.id,
        user_id: user.id,
      });
      const campaign = await db.AcCampaign.create({
        ac_list_id: list.id,
        user_id: user.id,
      });
      const job = await db.AcBackgroundJob.createJobAsync({}, {});
      await assert.rejects(
        completed((done) =>
          marketing.process(
            { type: "send-campaign", jobId: job.id, campaignId: campaign.id },
            done,
          ),
        ),
        /Twilio client not initialized/,
      );
      assert.equal((await job.reload()).error, "Twilio client not initialized");
      await completed((done) =>
        similarities.process(
          { type: "update-collection", groupId: group.id },
          done,
        ),
      );
    },
  );
}
