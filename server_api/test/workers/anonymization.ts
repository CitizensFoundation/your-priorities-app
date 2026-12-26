import assert from "node:assert/strict";
import { completed } from "../../src/utils/callback.js";
import type { WorkerFixture } from "./index.js";
import type { AnonymizationJob } from "../../src/services/workers/jobTypes.js";

export async function checkAnonymization({
  ctx,
  db,
  user,
  group,
  domain,
  jobs,
}: WorkerFixture) {
  const { default: worker } =
    await import("../../src/services/workers/anonymizations.js");
  const { anonymousSystemUser } =
    await import("../../src/services/utils/get_anonymous_system_user.js");
  const anonymous = await anonymousSystemUser();
  const run = (payload: AnonymizationJob) =>
    completed((done) => worker.process(payload, done));
  const client = { ip_address: "192.0.2.15", user_agent: "anonymization" };
  const author = await db.User.create({
    status: "active",
    name: "Contributor",
  });
  const community = await db.Community.create({
    ...client,
    name: "Notice",
    hostname: "notice",
    domain_id: domain.id,
    user_id: user.id,
    access: 1,
  });
  const target = await db.Group.create({
    name: "Subject",
    access: 1,
    user_id: user.id,
    community_id: community.id,
  });
  const common = {
    ...client,
    content_type: 0,
    status: "published",
    user_id: author.id,
  };
  const post = await db.Post.create({
    ...common,
    name: "Proposal",
    group_id: target.id,
    description: "Test",
    data: { contact: { email: "private@example.invalid" }, keep: true },
  });
  const outside = await db.Post.create({
    ...common,
    name: "Independent",
    group_id: group.id,
    description: "Elsewhere",
  });
  const point = await db.Point.create({
    ...common,
    post_id: post.id,
    value: 1,
    content: "A comment",
  });
  const revision = await db.PointRevision.create({
    ...common,
    point_id: point.id,
    value: 1,
    content: "A comment",
  });
  const direct = await db.Point.create({
    ...common,
    community_id: community.id,
    content: "Announcement",
    user_id: user.id,
    value: 0,
  });
  const vote = await db.Endorsement.create({
    ...common,
    post_id: post.id,
    user_id: user.id,
    value: 1,
  });
  const activity = await db.AcActivity.create({
    type: "activity.point.new",
    status: "active",
    access: 0,
    point_id: point.id,
    group_id: target.id,
    community_id: community.id,
    user_id: author.id,
    actor: { userId: author.id },
  });
  const request = {
    communityId: community.id,
    communityName: community.name,
    userId: user.id,
  };
  await ctx.test(
    "pre-anonymization notices contain only the recipient's contributions",
    async () => {
      const start = jobs.length;
      await run({ type: "notify-community-users", ...request });
      assert.equal(jobs.length, start + 2);
      assert.partialDeepStrictEqual(jobs[start], {
        name: "delayed-job",
        data: {
          workData: {
            userId: author.id,
            object: {
              type: "communityContentToBeAnonymized",
              postIds: [post.id],
              pointIds: [point.id],
            },
          },
        },
      });
      assert.partialDeepStrictEqual(jobs[start + 1], {
        data: {
          workData: { userId: user.id, object: { pointIds: [direct.id] } },
        },
      });
      assert.equal((await post.reload()).user_id, author.id);
    },
  );
  await ctx.test(
    "a revision failure rolls back anonymization and emits only the error notice",
    async (t) => {
      const start = jobs.length;
      t.mock.method(db.PointRevision, "update", async () => {
        throw new Error("revision error");
      });
      await assert.rejects(
        run({ type: "anonymize-community-content", ...request }),
        /revision error/,
      );
      assert.equal(jobs.length, start + 1);
      assert.partialDeepStrictEqual(jobs.at(-1), {
        data: {
          workData: { object: { type: "anonymizeCommunityContentError" } },
        },
      });
      assert.equal((await post.reload()).user_id, author.id);
      assert.equal(post.data?.contact?.email, "private@example.invalid");
      assert.equal((await activity.reload()).user_id, author.id);
      assert.equal((await vote.reload()).user_id, user.id);
    },
  );
  await ctx.test(
    "anonymization covers direct community points, revisions and votes without crossing communities",
    async () => {
      const start = jobs.length;
      await run({ type: "anonymize-community-content", ...request });
      for (const row of [post, point, direct, vote, revision]) {
        await row.reload();
        assert.equal(row.user_id, anonymous.id);
        assert.equal(row.ip_address, "127.0.0.1");
      }
      assert.deepEqual(post.data, { contact: {}, keep: true });
      assert.deepEqual((await activity.reload()).actor, {
        userId: anonymous.id,
      });
      assert.equal((await outside.reload()).user_id, author.id);
      assert.equal(jobs.length, start + 1);
      assert.partialDeepStrictEqual(jobs.at(-1), {
        data: {
          workData: { object: { type: "anonymizeCommunityContentDone" } },
        },
      });
    },
  );
  await ctx.test(
    "user anonymization requires a target and leaves other contributors untouched",
    async () => {
      await assert.rejects(
        run({ type: "anonymize-user-content" }),
        /Invalid userId/,
      );
      const otherVote = await db.Endorsement.create({
        ...common,
        post_id: outside.id,
        user_id: user.id,
        value: 1,
      });
      await run({ type: "anonymize-user-content", userId: author.id });
      assert.equal((await outside.reload()).user_id, anonymous.id);
      assert.equal((await otherVote.reload()).user_id, user.id);
    },
  );
}
