import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { statusEntry } from "../../src/models/bulk_status_update.js";

export async function checkBulkCommands(fixture: WorkerFixture) {
  const { db, user, ctx, jobs } = fixture;
  const { performUpdate } =
    await import("../../src/scripts/bulkStatusUpdates/performUpdate.js");
  const { performUpdateForStatus } =
    await import("../../src/scripts/bulkStatusUpdates/performUpdateForStatus.js");
  const { performUpdateForGroup } =
    await import("../../src/scripts/bulkStatusUpdates/performUpdateForGroup.js");
  const { mergeLatestPostsToUpdate } =
    await import("../../src/scripts/bulkStatusUpdates/mergeLatestPostsToUpdate.js");
  await ctx.test(
    "manual bulk updates roll back across posts, preserve templates on refresh and publish only once",
    async () => {
      const { community, group, post, client } = await deletionFixture(
        fixture,
        "manual-update",
      );
      const foreign = await deletionFixture(fixture, "manual-other");
      await post.update({ official_status: 1 });
      const createPost = (name: string) =>
        db.Post.create({
          ...client,
          user_id: user.id,
          group_id: group.id,
          content_type: 0,
          name,
          description: "Test",
          status: "published",
          official_status: 3,
        });
      const second = await createPost("Second");
      const extra = await createPost("Extra");
      const added = await createPost("New");
      const entry = {
        ...statusEntry(post),
        newOfficialStatus: 2,
        selectedTemplateTitle: "Update",
      };
      const update = await db.BulkStatusUpdate.create({
        name: "Manual",
        community_id: community.id,
        user_id: user.id,
        templates: [{ title: "Update", silentMode: true, content: "news" }],
        config: {
          emailHeader: "retain",
          groups: [
            {
              id: group.id,
              name: group.name,
              posts: [
                entry,
                { ...entry, id: foreign.post.id },
                { ...entry, id: second.id },
                {
                  ...entry,
                  id: extra.id,
                  selectedTemplateTitle: null,
                  uniqueStatusMessage: "Note",
                },
              ],
            },
          ],
        },
      });
      const args = [String(update.id), String(user.id)];
      const before = jobs.length;
      await assert.rejects(performUpdate(db, args), /outside configured group/);
      assert.equal((await post.reload()).official_status, 1);
      const stories = () =>
        db.Point.findAll({
          where: {
            group_id: group.id,
            content_type: db.Point.CONTENT_NEWS_STORY,
          },
          order: [["id", "ASC"]],
        });
      assert.equal((await stories()).length, 0);
      assert.equal(jobs.length, before);
      await mergeLatestPostsToUpdate(db, args);
      await update.reload();
      assert.equal(update.config?.emailHeader, "retain");
      const refreshed = update.config?.groups[0].posts;
      assert.deepEqual(
        refreshed?.map((p) => p.id),
        [post.id, second.id, extra.id, added.id],
      );
      assert.equal(refreshed?.[0].selectedTemplateTitle, "Update");
      assert.equal(refreshed?.[3].newOfficialStatus, null);
      await assert.rejects(
        performUpdateForGroup(db, [...args, String(foreign.group.id)]),
        /Group not found/,
      );
      assert.equal(
        await performUpdateForStatus(db, [...args, "1,4", String(extra.id)]),
        2,
      );
      assert.equal((await second.reload()).official_status, 3);
      assert.equal(
        await performUpdateForGroup(db, [...args, String(group.id)]),
        1,
      );
      assert.equal(await performUpdate(db, args), 0);
      const published = await stories();
      assert.deepEqual(
        published.map((story) => story.content),
        ["news", "Note", "news"],
      );
      assert.equal(
        await db.PointRevision.count({
          where: { point_id: published.map((p) => p.id) },
        }),
        3,
      );
      assert.equal((await second.reload()).official_status, 2);
      assert.equal((await added.reload()).official_status, 3);
      assert.equal((await update.reload()).sent_at, null);
      assert.equal(jobs.length - before, 3);
      assert.ok(
        jobs.slice(before).every((job) => !job.name.includes("notification")),
      );
    },
  );
}
