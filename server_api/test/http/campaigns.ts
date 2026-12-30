import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
import { completed } from "../../src/utils/callback.js";

export async function checkCampaigns({
  ctx,
  db,
  user,
  community,
  group,
  request,
  jobs,
}: HttpFixture) {
  const other = await db.Group.create({
    name: "Other campaign",
    community_id: community.id,
    access: 0,
    user_id: user.id,
  });
  await other.addGroupAdmin(user);
  const list = await db.AcList.findOne({
    where: { group_id: group.id },
    rejectOnEmpty: true,
  });
  const secondList = await db.AcList.create({
    group_id: other.id,
    user_id: user.id,
  });
  const campaign = await db.AcCampaign.create({
    ac_list_id: list.id,
    user_id: user.id,
  });
  const recipient = await db.AcListUser.create({ ac_list_id: list.id });
  const unrelated = await db.AcListUser.create({ ac_list_id: secondList.id });
  const opened = (groupId: number, recipientId: number) =>
    request(`/groups/${groupId}/marketingTrackingOpen`, "POST", {
      originalQueryParameters: {
        yc: String(campaign.id),
        yu: String(recipientId),
      },
    });
  await ctx.test(
    "campaign counters update together under concurrency within one group's list",
    async () => {
      assert.equal((await opened(other.id, recipient.id)).status, 404);
      assert.equal((await opened(group.id, unrelated.id)).status, 404);
      assert.equal((await unrelated.reload()).data, null);
      const responses = await Promise.all(
        [1, 2, 3].map(() => opened(group.id, recipient.id)),
      );
      for (const response of responses) assert.equal(response.status, 200);
      for (const row of [campaign, recipient])
        assert.equal((await row.reload()).data?.openCount, 3);
      db.AcListUser.addHook("afterUpdate", "trackingFailed", () => {
        throw new Error("tracking failed");
      });
      try {
        assert.equal((await opened(group.id, recipient.id)).status, 500);
      } finally {
        db.AcListUser.removeHook("afterUpdate", "trackingFailed");
      }
      for (const row of [campaign, recipient])
        assert.equal((await row.reload()).data?.openCount, 3);
    },
  );
  await ctx.test(
    "campaign status is limited to its owner, group and job type",
    async () => {
      const before = jobs.length;
      await completed((done) => db.AcCampaign.sendCampaign(campaign.id, done));
      assert.equal(jobs.length, before + 1);
      const { name, data } = jobs[before];
      assert.equal(name, "process-marketing");
      const { jobId } = data as { jobId: number };
      const status = (groupId: number) =>
        request(`/groups/${groupId}/${jobId}/getCampaignSendStatus`);
      const response = await status(group.id);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        id: jobId,
        progress: 5,
        error: null,
        data: {},
      });
      assert.equal((await status(other.id)).status, 404);
      const job = await db.AcBackgroundJob.findByPk(jobId, {
        rejectOnEmpty: true,
      });
      const meta = job.internal_data;
      for (const patch of [
        { userId: user.id + 1 },
        { type: "process-reports" },
      ]) {
        await job.update({ internal_data: { ...meta, ...patch } });
        assert.equal((await status(group.id)).status, 404);
      }
      await job.update({ internal_data: {} });
      assert.equal((await status(group.id)).status, 404);
    },
  );
}
