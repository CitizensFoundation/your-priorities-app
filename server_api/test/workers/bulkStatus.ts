import assert from "node:assert/strict";
import { completed } from "../../src/utils/callback.js";
import type { WorkerFixture } from "./index.js";
import type { BulkConfig } from "../../src/models/documents.js";

export async function checkBulkStatus({
  ctx,
  db,
  domain,
  community,
  user,
  jobs,
}: WorkerFixture) {
  const { default: bulk } =
    await import("../../src/services/workers/bulk_status_update.js");
  const { default: delivery } =
    await import("../../src/services/workers/notification_delivery.js");
  const { default: activity } =
    await import("../../src/services/workers/activity.js");
  const client = { ip_address: "127.0.0.1", user_agent: "bulk" };
  const groups = await db.Group.bulkCreate(
    ["Source", "Destination"].map((name) => ({
      name,
      user_id: user.id,
      community_id: community.id,
      access: 0,
    })),
  );
  const other = await db.Community.create({
    ...client,
    domain_id: domain.id,
    user_id: user.id,
    access: 1,
    name: "Other",
    hostname: "another-community",
  });
  const outside = await db.Group.create({
    name: "Outside",
    user_id: user.id,
    community_id: other.id,
    access: 1,
  });
  const posts = await db.Post.bulkCreate(
    ["First", "Second"].map((name) => ({
      ...client,
      name,
      user_id: user.id,
      description: "Test",
      status: "published",
      group_id: groups[0].id,
      content_type: 0,
    })),
  );
  const subscriber = await db.User.create({
    name: "Voter",
    email: "bulk-voter@example.invalid",
    status: "active",
  });
  for (const post of posts)
    await db.Endorsement.create({
      ...client,
      user_id: subscriber.id,
      post_id: post.id,
      value: 1,
      status: "active",
    });
  const config: BulkConfig = {
    emailHeader: "Summary",
    groups: [
      {
        id: groups[0].id,
        name: groups[0].name,
        posts: posts.map((post, index) => ({
          id: post.id,
          name: post.name,
          currentOfficialStatus: 0,
          location: null,
          newOfficialStatus: 2,
          selectedTemplateTitle: index ? null : "Updated",
          uniqueStatusMessage: index ? "Custom" : null,
          moveToGroupId: groups[1].id,
        })),
      },
    ],
  };
  const update = await db.BulkStatusUpdate.create({
    name: "Test",
    user_id: user.id,
    community_id: community.id,
    config,
    templates: [{ title: "Updated", content: "Message from template" }],
  });
  const payload = { bulkStatusUpdateId: update.id };
  const perform = () => completed((done) => bulk.process(payload, done));
  const before = jobs.length;
  const unchanged = async () => {
    assert.equal(jobs.length, before);
    assert.equal((await update.reload()).sent_at, null);
    for (const post of posts) {
      await post.reload();
      assert.equal(post.group_id, groups[0].id);
      assert.equal(post.official_status, 0);
      assert.equal(
        await db.PostStatusChange.count({ where: { post_id: post.id } }),
        0,
      );
    }
  };
  await ctx.test(
    "legacy deliveries and verify-mode bulk jobs cannot change posts or send emails",
    async () => {
      await completed((done) => delivery.process(payload, done));
      await completed((done) =>
        bulk.process({ ...payload, verifyMode: true }, done),
      );
      await unchanged();
    },
  );
  await ctx.test(
    "a bad second destination rolls back the whole bulk status change",
    async () => {
      const bad = structuredClone(config);
      bad.groups[0].posts[1].moveToGroupId = outside.id;
      await update.update({ config: bad });
      await assert.rejects(perform(), /outside the bulk update community/);
      await unchanged();
      await update.update({ config });
    },
  );
  await ctx.test(
    "repeated bulk jobs move posts once and produce one summary per distinct voter",
    async () => {
      await Promise.all([perform(), perform()]);
      assert.ok((await update.reload()).sent_at);
      assert.equal(jobs.length, before + 3);
      for (const [index, post] of posts.entries()) {
        await post.reload();
        assert.equal(post.group_id, groups[1].id);
        assert.equal(post.official_status, 2);
        const changes = await db.PostStatusChange.findAll({
          where: { post_id: post.id },
        });
        assert.deepEqual(
          changes.map((item) => item.content),
          [index ? "Custom" : "Message from template"],
        );
      }
      for (const { name, data } of jobs.slice(before)) {
        assert.equal(name, "process-activity");
        assert.ok(
          data &&
            typeof data === "object" &&
            "id" in data &&
            typeof data.id === "number",
        );
        await completed((done) =>
          activity.process({ id: Number(data.id) }, done),
        );
      }
      assert.equal(jobs.length, before + 4);
      const summary = await db.AcNotification.findOne({
        where: {
          type: "notification.bulk.status.update",
          user_id: subscriber.id,
        },
        rejectOnEmpty: true,
      });
      await completed((done) => delivery.process({ id: summary.id }, done));
      assert.partialDeepStrictEqual(jobs.at(-1), {
        name: "send-one-email",
        data: {
          template: "bulk_status_update",
          emailHeader: "Summary",
          user: { id: subscriber.id },
          bulkStatusUpdateId: update.id,
        },
      });
    },
  );
}
