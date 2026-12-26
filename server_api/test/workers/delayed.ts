import assert from "node:assert/strict";
import type { WorkerFixture } from "./index.js";
import { completed } from "../../src/utils/callback.js";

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

  await ctx.test(
    "folder recounts roll up totals once per level and detect cycles before writing",
    async () => {
      const common = {
        user_id: user.id,
        community_id: community.id,
        access: 1,
      };
      const top = await db.Group.create({ ...common, name: "Top" });
      const folder = await db.Group.create({
        ...common,
        name: "Parent",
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
        assert.equal(item.counter_users, 1);
      }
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
