import assert from "node:assert/strict";
import { hiddenPointGroup } from "../../src/services/engine/notifications/deliveryFilter.js";
import { completed } from "../../src/utils/callback.js";
import type { HttpFixture } from "../backendHttp.js";
import { deletionFixture } from "../workers/deletion.js";

export async function checkReportNotifications(fixture: HttpFixture) {
  const { ctx, db, request, user } = fixture;
  async function list() {
    const response = await request("/notifications");
    assert.equal(response.status, 200);
    return (await response.json()) as {
      unViewedCount: number;
      notifications: {
        id: number;
        type: string;
        AcActivities: {
          id: number;
          Post?: { name: string };
          Point?: { content: string };
        }[];
      }[];
    };
  }
  async function discussion(name: string) {
    const target = await deletionFixture(fixture, name);
    const { author, group, community, domain } = target;
    await community.update({ user_id: author.id });
    await group.update({ user_id: author.id, access: db.Group.ACCESS_CLOSED });
    async function report(keys: { post_id?: number; point_id?: number }) {
      const activity = await db.AcActivity.create({
        type: "activity.report.content",
        status: "active",
        access: db.AcActivity.ACCESS_GROUP,
        user_id: author.id,
        domain_id: domain.id,
        community_id: community.id,
        group_id: group.id,
        ...keys,
      });
      await completed((done) =>
        db.AcNotification.createReportNotifications(author, activity, done),
      );
      return (page: Awaited<ReturnType<typeof list>>) =>
        page.notifications.find(
          (row) =>
            row.type === "notification.report.content" &&
            row.AcActivities.some(({ id }) => id === activity.id),
        );
    }
    return { ...target, report };
  }

  await ctx.test(
    "community reviewers see blocked reports in closed groups until their grant is revoked",
    async () => {
      const { community, post, point, report } =
        await discussion("review-community");
      await community.addCommunityAdmin(user);
      const baseline = (await list()).unViewedCount;
      const postReport = await report({ post_id: post.id });
      const pointReport = await report({ point_id: point.id });
      // The reviewer has no separate access to the closed group.
      assert.ok(postReport(await list()));
      await post.update({ status: "blocked" });
      await point.update({ status: "blocked" });
      const page = await list();
      const notice = postReport(page);
      assert.ok(notice);
      assert.equal(notice.AcActivities[0].Post?.name, post.name);
      assert.equal(
        pointReport(page)?.AcActivities[0].Point?.content,
        point.content,
      );
      assert.equal(page.unViewedCount, baseline + 2);
      const viewedIds = [notice.id];
      const mark = await request("/notifications/setIdsViewed", "PUT", {
        viewedIds,
      });
      assert.deepEqual(await mark.json(), {
        viewedIds,
        unViewedCount: baseline + 1,
      });
      await community.removeCommunityAdmin(user);
      const revoked = await list();
      assert.equal(postReport(revoked), undefined);
      assert.equal(pointReport(revoked), undefined);
      assert.equal(revoked.unViewedCount, baseline);
    },
  );

  await ctx.test(
    "only reports bypass publication for group reviewers and membership cannot replace a revoked grant",
    async () => {
      const { group, post, point, activity, report } =
        await discussion("review-group");
      await group.addGroupAdmin(user);
      const baseline = (await list()).unViewedCount;
      const ordinary = await db.AcNotification.create({
        user_id: user.id,
        type: "notification.point.new",
        priority: 1,
      });
      await ordinary.addAcActivity(activity);
      await point.update({ status: "blocked" });
      const pointReport = await report({
        post_id: post.id,
        point_id: point.id,
      });
      const blocked = await list();
      assert.equal(
        pointReport(blocked)?.AcActivities[0].Point?.content,
        point.content,
      );
      assert.ok(!blocked.notifications.some(({ id }) => id === ordinary.id));
      assert.equal(blocked.unViewedCount, baseline + 1);
      await point.update({ deleted: true });
      const deleted = await list();
      assert.equal(pointReport(deleted), undefined);
      assert.equal(deleted.unViewedCount, baseline);
      await point.update({ deleted: false, status: "published" });
      await group.addGroupUser(user);
      // Revoke after selecting the page, before loading its content.
      const hook = "revoke-report-reviewer";
      db.AcNotification.addHook("afterFind", hook, async () => {
        db.AcNotification.removeHook("afterFind", hook);
        await group.removeGroupAdmin(user);
      });
      try {
        const member = await list();
        assert.ok(member.notifications.some(({ id }) => id === ordinary.id));
        assert.equal(pointReport(member), undefined);
        assert.equal(member.unViewedCount, baseline + 1);
      } finally {
        db.AcNotification.removeHook("afterFind", hook);
      }
    },
  );

  await ctx.test(
    "reports on shared news follow the story's community, never a stale activity or placeholder grant",
    async (t) => {
      const { community, group, point, report } =
        await discussion("review-news");
      await group.update({ name: hiddenPointGroup, community_id: null });
      t.after(async () => {
        await group.update({ name: "review-news", community_id: community.id });
      });
      await point.update({
        post_id: null,
        community_id: community.id,
        status: "blocked",
      });
      await community.addCommunityAdmin(user);
      const baseline = (await list()).unViewedCount;
      const newsReport = await report({ point_id: point.id });
      assert.equal(
        newsReport(await list())?.AcActivities[0].Point?.content,
        point.content,
      );
      await point.update({ community_id: fixture.community.id });
      assert.equal(newsReport(await list()), undefined);
      await point.update({ community_id: community.id });
      await group.addGroupAdmin(user);
      await community.removeCommunityAdmin(user);
      const revoked = await list();
      assert.equal(newsReport(revoked), undefined);
      assert.equal(revoked.unViewedCount, baseline);
    },
  );
}
