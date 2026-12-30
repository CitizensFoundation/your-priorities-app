import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
import { deletionFixture } from "../workers/deletion.js";
import { overlap } from "../workers/overlap.js";

export async function checkGroupMerges(fixture: HttpFixture) {
  const { ctx, db, user, request } = fixture;
  const { movePost } =
    await import("../../src/services/engine/posts/movePost.js");
  const merge = async (from: number, to: number, signedIn = true) =>
    (await request(`/groups/${from}/${to}/mergeWithGroup`, "PUT", {}, signedIn))
      .status;
  const discussion = (name: string) =>
    deletionFixture(fixture, "merge-" + name);
  const location = ({
    group,
    community,
    domain,
  }: Awaited<ReturnType<typeof discussion>>) => ({
    group_id: group.id,
    community_id: community.id,
    domain_id: domain.id,
  });

  await ctx.test(
    "merging groups moves whole discussions, refreshes totals and keeps replies usable",
    async () => {
      const source = await discussion("from");
      const target = await discussion("to");
      const { group, post, point, activity, author, client } = source;
      const category = await db.Category.create({
        name: "Source",
        description: "Only here",
        group_id: group.id,
      });
      await post.update({ category_id: category.id });
      const second = await db.Post.create({
        ...client,
        name: "Second post",
        description: "",
        user_id: author.id,
        content_type: 0,
        group_id: group.id,
        status: "published",
        category_id: category.id,
      });
      const original = location(source);
      const destination = location(target);
      const base = {
        ...client,
        ...original,
        user_id: author.id,
        post_id: second.id,
        content: "Awaiting review",
        value: 1,
        status: "blocked",
      };
      const hidden = await db.Point.create(base);
      const deleted = await db.Point.create({ ...base, deleted: true });
      const event = await db.AcActivity.create({
        ...original,
        post_id: second.id,
        point_id: hidden.id,
        user_id: author.id,
        access: 0,
        type: "activity.point.new",
        status: "inactive",
      });
      const folder = await db.Group.create({
        name: "Containing folder",
        access: 0,
        is_group_folder: true,
        community_id: target.community.id,
        counter_posts: 1,
        counter_points: 1,
      });
      await target.group.update({ in_group_folder_id: folder.id });
      await group.update({ counter_posts: 2, counter_points: 1 });
      const saved = {
        user_id: user.id,
        ac_activity_id: activity.id,
        latest_activity_at: activity.created_at,
      };
      const direct = await db.AcNewsFeedItem.create({
        ...saved,
        ...original,
        post_id: post.id,
        type: "newsFeed.from.notification.should",
      });
      const dynamic = await db.AcNewsFeedItem.create({
        ...saved,
        group_id: group.id,
        type: "newsFeed.dynamic.recommendation",
      });
      const range = await db.AcNewsFeedProcessedRange.create({
        user_id: user.id,
        group_id: target.group.id,
        oldest_activity_at: activity.created_at,
        latest_activity_at: activity.created_at,
      });
      assert.equal(await merge(group.id, target.group.id), 200);
      for (const row of [post, second]) {
        await row.reload();
        assert.equal(row.group_id, target.group.id);
        assert.equal(row.category_id, null);
      }
      for (const row of [point, activity, direct])
        assert.partialDeepStrictEqual(
          (await row.reload()).toJSON(),
          destination,
        );
      assert.partialDeepStrictEqual(
        (await db.Point.unscoped().findByPk(hidden.id))?.toJSON(),
        { ...destination, status: "blocked" },
      );
      assert.partialDeepStrictEqual(
        (await db.Point.unscoped().findByPk(deleted.id))?.toJSON(),
        { ...original, deleted: true },
      );
      assert.partialDeepStrictEqual(
        (await db.AcActivity.unscoped().findByPk(event.id))?.toJSON(),
        { ...destination, status: "inactive" },
      );
      assert.equal(await db.AcNewsFeedItem.findByPk(dynamic.id), null);
      assert.equal(await db.AcNewsFeedProcessedRange.findByPk(range.id), null);
      for (const row of [group, source.community, source.domain]) {
        await row.reload();
        assert.deepEqual(
          [row.counter_posts, row.counter_points],
          [0, 0],
          row.name,
        );
      }
      for (const row of [
        target.group,
        folder,
        target.community,
        target.domain,
      ]) {
        await row.reload();
        assert.deepEqual(
          [row.counter_posts, row.counter_points],
          [3, 2],
          row.name,
        );
      }
      const response = await request(
        "/points/" + point.id + "/comment",
        "POST",
        { comment: { content: "After the merge" } },
      );
      assert.equal(response.status, 200);
      const reply = await db.Point.findOne({
        where: { parent_point_id: point.id },
        rejectOnEmpty: true,
      });
      assert.partialDeepStrictEqual(reply.toJSON(), {
        ...destination,
        post_id: post.id,
      });
    },
  );

  await ctx.test(
    "a private merge takes reply-only activities, direct notifications and their saved feed ranges with it",
    async () => {
      const source = await discussion("legacy");
      const target = await discussion("legacy-private");
      const { point, activity, author, client } = source;
      await target.group.update({ access: db.Group.ACCESS_SECRET });
      await activity.update({ post_id: null });
      await db.PointRevision.create({
        ...client,
        point_id: point.id,
        user_id: user.id,
        value: 1,
        status: "published",
        content: "Discussion history",
      });
      const page = async (groupId: number) => {
        const response = await request("/news_feeds/groups/" + groupId);
        assert.equal(response.status, 200);
        return ((await response.json()) as { activities: { id: number }[] })
          .activities;
      };
      assert.partialDeepStrictEqual(await page(source.group.id), [
        {
          id: activity.id,
          Point: {
            id: point.id,
            PointRevisions: [{ content: "Discussion history" }],
          },
        },
      ]);
      const saved = {
        user_id: user.id,
        group_id: source.group.id,
        ac_activity_id: activity.id,
        type: "newsFeed.dynamic.recommendation",
      };
      const item = await db.AcNewsFeedItem.findOne({
        where: saved,
        rejectOnEmpty: true,
      });
      const direct = await db.AcNewsFeedItem.create({
        ...location(source),
        user_id: author.id,
        ac_activity_id: activity.id,
        type: "newsFeed.from.notification.should",
        latest_activity_at: activity.created_at,
      });
      const ranges = await db.AcNewsFeedProcessedRange.bulkCreate(
        [
          { group_id: target.group.id },
          { community_id: target.community.id },
          { domain_id: target.domain.id },
        ].map((scope) => ({
          ...scope,
          user_id: author.id,
          oldest_activity_at: activity.created_at,
          latest_activity_at: activity.created_at,
        })),
      );
      assert.equal(await merge(source.group.id, target.group.id), 200);
      await point.update({ content: "For private members" });
      assert.deepEqual(await page(source.group.id), []);
      assert.ok(
        (await page(target.group.id)).some((row) => row.id === activity.id),
      );
      const destination = location(target);
      assert.partialDeepStrictEqual(
        (await activity.reload()).toJSON(),
        destination,
      );
      assert.partialDeepStrictEqual(
        (await direct.reload()).toJSON(),
        destination,
      );
      assert.equal(await db.AcNewsFeedItem.findByPk(item.id), null);
      for (const range of ranges)
        assert.equal(
          await db.AcNewsFeedProcessedRange.findByPk(range.id),
          null,
        );
      // Replaying an old source selection must not expose the moved reply or its revisions.
      await db.AcNewsFeedItem.create({
        ...saved,
        latest_activity_at: activity.created_at,
      });
      assert.deepEqual(await page(source.group.id), []);
    },
  );

  await ctx.test(
    "reply-only activity moves include inactive events on blocked points and exclude deleted rows",
    async () => {
      const source = await discussion("legacy-hidden");
      const target = await discussion("legacy-hidden-to");
      const { point, post, author, client } = source;
      const original = location(source);
      await point.update({ status: "blocked" });
      const gone = await db.Point.create({
        ...client,
        ...original,
        post_id: post.id,
        user_id: author.id,
        status: "published",
        content: "Removed",
        value: 1,
        deleted: true,
      });
      const event = {
        ...original,
        user_id: author.id,
        access: 0,
        type: "activity.point.new",
        status: "inactive",
        point_id: point.id,
        post_id: null,
      };
      const [hidden, removed, deletedPoint, otherPost] =
        await db.AcActivity.bulkCreate([
          { ...event, group_id: null },
          { ...event, deleted: true },
          { ...event, point_id: gone.id },
          { ...event, post_id: target.post.id },
        ]);
      assert.equal(await merge(source.group.id, target.group.id), 200);
      const reload = (id: number) =>
        db.AcActivity.unscoped().findByPk(id, { rejectOnEmpty: true });
      assert.partialDeepStrictEqual((await reload(hidden.id)).toJSON(), {
        ...location(target),
        status: "inactive",
      });
      for (const row of [removed, deletedPoint, otherPost])
        assert.partialDeepStrictEqual(
          (await reload(row.id)).toJSON(),
          original,
        );
    },
  );
  await ctx.test(
    "a merge requires both group administrators' rights and an ordinary destination",
    async () => {
      const source = await discussion("access");
      const target = await discussion("access-to");
      const from = source.group.id,
        to = target.group.id;
      assert.equal(await merge(from, to, false), 401);
      await source.group.update({ user_id: source.author.id });
      assert.equal(await merge(from, to), 401);
      await source.group.addGroupAdmin(user.id);
      await target.group.update({ user_id: target.author.id });
      assert.equal(await merge(from, to), 403);
      await target.group.addGroupAdmin(user.id);
      await target.group.update({ is_group_folder: true });
      assert.equal(await merge(from, to), 404);
      assert.equal(await merge(from, from), 200);
      assert.equal((await source.post.reload()).group_id, from);
      await target.group.update({ is_group_folder: false });
      assert.equal(await merge(from, to), 200);
      assert.equal((await source.post.reload()).group_id, to);
    },
  );

  await ctx.test(
    "a merge leaves a discussion moved to an unauthorized third group alone",
    async () => {
      const source = await discussion("outgoing");
      const target = await discussion("outgoing-to");
      const third = await discussion("third");
      await third.group.update({ user_id: third.author.id });
      await overlap(
        db,
        (transaction) => movePost(source.post, location(third), transaction),
        async () => {
          assert.equal(await merge(source.group.id, target.group.id), 200);
        },
      );
      assert.equal((await source.post.reload()).group_id, third.group.id);
      for (const row of [source.point, source.activity])
        assert.partialDeepStrictEqual(
          (await row.reload()).toJSON(),
          location(third),
        );
    },
  );

  await ctx.test(
    "a merge locks blocked replies before groups and checks permissions after waiting",
    async () => {
      const source = await discussion("revoked");
      const target = await discussion("revoked-to");
      await source.point.update({ status: "blocked" });
      await target.group.update({ user_id: target.author.id });
      await target.group.addGroupAdmin(user.id);
      await overlap(
        db,
        (transaction) =>
          db.Point.unscoped().findByPk(source.point.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        async () => {
          assert.equal(await merge(source.group.id, target.group.id), 403);
        },
        async (transaction) => {
          const available = await db.Group.findAll({
            attributes: ["id"],
            where: { id: [source.group.id, target.group.id] },
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
            skipLocked: true,
          });
          assert.equal(available.length, 2);
          await target.group.removeGroupAdmin(user.id, { transaction });
        },
      );
      assert.equal((await source.post.reload()).group_id, source.group.id);
      assert.equal((await source.activity.reload()).group_id, source.group.id);
    },
  );

  await ctx.test(
    "a merge waits for a pending destination admin revocation",
    async () => {
      const source = await discussion("revoking");
      const target = await discussion("revoking-to");
      await target.group.update({ user_id: target.author.id });
      await target.group.addGroupAdmin(user.id);
      await overlap(
        db,
        (transaction) =>
          target.group.removeGroupAdmin(user.id, { transaction }),
        async () => {
          assert.equal(await merge(source.group.id, target.group.id), 403);
        },
      );
      assert.equal((await source.post.reload()).group_id, source.group.id);
      assert.equal((await source.point.reload()).group_id, source.group.id);
    },
  );

  await ctx.test(
    "continuous arrivals abort a merge after three attempts without moving anything",
    async () => {
      const source = await discussion("unstable");
      const target = await discussion("unstable-to");
      const hook = "incomingMergePost";
      let attempts = 0;
      db.Group.addHook("afterFind", hook, async (_, options) => {
        if (!options.lock) return;
        const { transaction } = options;
        assert.ok(transaction);
        attempts++;
        await db.Post.create(
          {
            ...source.client,
            name: "Incoming",
            description: "",
            content_type: 0,
            group_id: source.group.id,
            user_id: user.id,
            status: "published",
          },
          { transaction },
        );
      });
      try {
        assert.equal(await merge(source.group.id, target.group.id), 409);
      } finally {
        db.Group.removeHook("afterFind", hook);
      }
      assert.equal(attempts, 3);
      assert.equal(
        await db.Post.count({ where: { group_id: source.group.id } }),
        1,
      );
      assert.equal((await source.post.reload()).group_id, source.group.id);
      assert.equal((await source.point.reload()).group_id, source.group.id);
      assert.equal((await source.activity.reload()).group_id, source.group.id);
    },
  );

  for (const transfer of ["destination", "arrival"] as const) {
    await ctx.test(
      transfer === "destination"
        ? "a merge reads the destination's new community and domain after waiting for its lock"
        : "a merge restarts for a post that entered the source while it was waiting",
      async () => {
        const source = await discussion(transfer + "-from");
        const target = await discussion(transfer + "-to");
        const other = await discussion(transfer + "-other");
        await overlap(
          db,
          (transaction) =>
            db.Group.findByPk(target.group.id, {
              transaction,
              lock: transaction.LOCK.NO_KEY_UPDATE,
            }),
          async () => {
            assert.equal(await merge(source.group.id, target.group.id), 200);
          },
          async (transaction) => {
            if (transfer === "destination") {
              await target.group.update(
                { community_id: other.community.id },
                { transaction },
              );
            } else {
              await other.post.update(
                { group_id: source.group.id },
                { transaction },
              );
              await other.point.update(
                { group_id: source.group.id },
                { transaction },
              );
              await other.activity.update(location(source), { transaction });
            }
          },
        );
        const expected =
          transfer === "destination"
            ? { ...location(other), group_id: target.group.id }
            : location(target);
        for (const item of transfer === "destination"
          ? [source]
          : [source, other]) {
          assert.equal((await item.post.reload()).group_id, target.group.id);
          for (const row of [item.point, item.activity])
            assert.partialDeepStrictEqual(
              (await row.reload()).toJSON(),
              expected,
            );
        }
      },
    );
  }

  await ctx.test(
    "a failed merge feed update rolls back posts, replies, activities and counters",
    async () => {
      const source = await discussion("rollback");
      const target = await discussion("rollback-to");
      const hook = "failMergeFeed";
      let failed = false;
      db.AcNewsFeedItem.addHook("beforeBulkUpdate", hook, () => {
        failed = true;
        throw new Error("Injected merge feed failure");
      });
      try {
        assert.equal(await merge(source.group.id, target.group.id), 500);
      } finally {
        db.AcNewsFeedItem.removeHook("beforeBulkUpdate", hook);
      }
      assert.ok(failed);
      for (const row of [source.post, source.point, source.activity])
        assert.equal((await row.reload()).group_id, source.group.id);
      assert.equal((await target.group.reload()).counter_posts, 0);
    },
  );
}
