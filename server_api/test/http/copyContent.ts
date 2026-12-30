import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { completed } from "../../src/utils/callback.js";
import type { DelayedJob } from "../../src/services/workers/jobTypes.js";
import type { HttpFixture } from "../backendHttp.js";
import { deletionFixture } from "../workers/deletion.js";
import { translationKey } from "../../src/services/models/translation/keys.js";

export async function checkContentCopy(fixture: HttpFixture) {
  const { ctx, db, user, jobs } = fixture;
  const {
    copyCommunityWithEverything,
    copyPost,
    copyGroup,
    copyCommunityNoUsersNoEndorsementsOneGroup,
  } = await import("../../src/utils/copy_utils.js");
  const {
    client,
    domain,
    community,
    group,
    author,
    post,
    point,
    vote,
    quality,
  } = await deletionFixture(fixture, "complete-copy");
  await vote.update({ value: 2 });
  await quality.update({ value: -3 });
  const root = await db.Group.create({
    name: "Outer folder",
    is_group_folder: true,
    community_id: community.id,
    access: 0,
    counter_posts: 111,
    counter_points: 222,
  });
  const folder = await db.Group.create({
    name: "Folder",
    in_group_folder_id: root.id,
    is_group_folder: true,
    community_id: community.id,
    access: 0,
  });
  await group.update({ in_group_folder_id: folder.id });
  await community.addCommunityUser(author);
  await group.addGroupUser(author);
  await group.addGroupUser(user);
  const category = await db.Category.create({
    name: "Original",
    description: "Topic",
    group_id: group.id,
  });
  const image = await db.Image.create(client);
  const audio = await db.Audio.create({ ...client, listenable: true });
  await group.addGroupLogoImage(image);
  await category.addCategoryIconImage(image);
  await post.addPostHeaderImage(image);
  await point.addPointAudio(audio);
  await post.update({
    category_id: category.id,
    public_data: { ratings: { 0: { count: 5, sum: 25, averageRating: 5 } } },
  });
  await db.PostRevision.create({
    post_id: post.id,
    user_id: author.id,
    name: "Old title",
    description: "Original",
  });
  await db.PointRevision.create({
    ...client,
    point_id: point.id,
    user_id: user.id,
    content: "Newest",
    status: "published",
    value: 1,
  });
  await db.Rating.create({
    ...client,
    user_id: user.id,
    post_id: post.id,
    type_index: 0,
    value: 0,
  });
  await db.Point.create({
    ...client,
    content: "Nested",
    content_type: 0,
    status: "published",
    value: -1,
    parent_point_id: point.id,
    post_id: post.id,
    group_id: group.id,
    user_id: author.id,
  });
  const texts = [
    ["postName", post.id, post.name],
    ["postName", post.id, "Old title"],
    ["pointContent", point.id, "Newest"],
    ["GroupQuestions", group.id, "Questions"],
  ] as const;
  const key = (type: string, id: number, text: string) =>
    translationKey(type, id, "zh-TW", text);
  for (const [type, id, text] of texts)
    await db.AcTranslationCache.create({
      index_key: key(type, id, text),
      content: "translated",
    });
  const lookup = (type: string, id: number, text: string) =>
    db.AcTranslationCache.findOne({
      where: { index_key: key(type, id, text) },
    });

  await ctx.test(
    "a late failure rolls back the complete tree, translations and queued copy events",
    async (t) => {
      const counts = () =>
        Promise.all([
          db.Community.count(),
          db.Group.count(),
          db.Post.count(),
          db.Point.count(),
          db.PointQuality.count(),
          db.AcTranslationCache.count(),
          db.Endorsement.count(),
          jobs.length,
        ]);
      const before = await counts();
      t.mock.method(db.Rating, "bulkCreate", async () => {
        throw new Error("injected write failure");
      });
      await assert.rejects(
        copyCommunityWithEverything(community.id, domain.id, {
          createCopyActivities: true,
        }),
        /injected write failure/,
      );
      assert.deepEqual(await counts(), before);
    },
  );
  await ctx.test(
    "a full copy reconnects folders, categories, revisions, replies, votes, media, activities and translations",
    async () => {
      const start = jobs.length;
      const target = await copyCommunityWithEverything(
        community.id,
        domain.id,
        { createCopyActivities: true },
      );
      const copy = await db.Group.findByPk(target.groupMapping.get(group.id));
      assert.ok(copy);
      assert.notEqual(copy.id, group.id);
      assert.equal(copy.in_group_folder_id, target.groupMapping.get(folder.id));
      assert.equal(await target.hasCommunityUser(author), true);
      assert.equal(await copy.hasGroupUser(author), true);
      assert.equal(await copy.hasGroupLogoImage(image), true);
      assert.equal(target.counter_posts, 1);
      assert.equal(target.counter_points, 2);
      for (const source of [folder, root]) {
        const copied = await db.Group.findByPk(
          target.groupMapping.get(source.id),
        );
        assert.ok(copied);
        assert.equal(copied.counter_posts, 1);
        assert.equal(copied.counter_points, 2);
        assert.equal(copied.counter_users, 2);
      }
      assert.equal((await root.reload()).counter_posts, 111);
      const [proposal] = await copy.getPosts();
      assert.notEqual(proposal.category_id, category.id);
      const topic = await proposal.getCategory();
      assert.ok(topic);
      assert.equal(topic.group_id, copy.id);
      assert.equal(await topic.hasCategoryIconImage(image), true);
      assert.equal((await proposal.getPostRevisions())[0].name, "Old title");
      assert.equal(await proposal.hasPostHeaderImage(image), true);
      assert.equal(proposal.counter_endorsements_up, 1);
      assert.equal(await proposal.countEndorsements(), 1);
      assert.equal((await proposal.getEndorsements())[0].group_id, copy.id);
      assert.equal((await proposal.getRatings())[0].value, 0);
      assert.deepEqual(proposal.public_data?.ratings?.[0], {
        count: 1,
        sum: 0,
        averageRating: 0,
      });
      const [parent, reply] = await proposal.getPoints({
        order: [["id", "asc"]],
      });
      assert.equal(reply.parent_point_id, parent.id);
      assert.equal(parent.community_id, target.id);
      assert.equal(await parent.hasPointAudio(audio), true);
      assert.equal((await parent.getPointRevisions())[0].content, "Newest");
      assert.equal((await parent.getPointQualities())[0].value, -3);
      assert.equal(parent.counter_quality_down, 1);
      assert.equal(parent.counter_quality_up, 0);
      const [activity] = await db.AcActivity.findAll({
        where: { post_id: proposal.id },
      });
      assert.equal(activity.point_id, parent.id);
      assert.equal(activity.community_id, target.id);
      assert.equal(activity.group_id, copy.id);
      assert.equal(
        (await lookup("pointContent", parent.id, "Newest"))?.content,
        "translated",
      );
      assert.ok(await lookup("postName", proposal.id, post.name));
      assert.equal(await lookup("postName", proposal.id, "Old title"), null);
      assert.ok(await lookup("GroupQuestions", copy.id, "Questions"));
      const sent = jobs
        .slice(start)
        .filter((job) => job.name === "delayed-job");
      assert.equal(sent.length, 6);
      for (const { data } of sent) {
        const { workData } = data as {
          workData: { postId: number; access: number };
        };
        assert.equal(workData.postId, proposal.id);
        assert.equal(workData.access, db.AcActivity.ACCESS_PRIVATE);
      }
    },
  );
  await ctx.test(
    "copied votes, qualities and ratings send analytics using only the new rows",
    async (t) => {
      const { default: delayed } =
        await import("../../src/services/workers/delayed_jobs.js");
      const { default: worker } =
        await import("../../src/services/workers/activity.js");
      const src = await deletionFixture(fixture, "copy-actions");
      const common = { ...src.client, user_id: user.id, status: "active" };
      await db.Endorsement.create({
        ...common,
        post_id: src.post.id,
        value: -2,
        user_agent: "against",
      });
      await db.PointQuality.create({
        ...common,
        user_id: src.author.id,
        point_id: src.point.id,
        value: 3,
        user_agent: "helpful",
      });
      await db.Rating.create({
        ...src.client,
        user_id: user.id,
        post_id: src.post.id,
        point_id: src.point.id,
        type_index: 0,
        value: 0,
        user_agent: "rating",
      });
      const withdrawn = { ...common, user_id: author.id, value: 0 };
      await db.Endorsement.create({ ...withdrawn, post_id: src.post.id });
      await db.PointQuality.create({ ...withdrawn, point_id: src.point.id });
      const start = jobs.length;
      const target = await copyPost(src.post.id, src.group.id, {
        copyPoints: true,
        createCopyActivities: true,
        skipActivities: true,
      });
      const [reply] = await target.getPoints();
      const [positive, negative] = await target.getEndorsements({
        order: [["id", "asc"]],
      });
      const [unhelpful, helpful] = await reply.getPointQualities({
        order: [["id", "asc"]],
      });
      const [rating] = await target.getRatings();
      assert.equal(rating.point_id, reply.id);
      const actions = [
        ["post.endorsement", "endorsementId", positive, "endorse"],
        ["post.opposition", "endorsementId", negative, "oppose"],
        ["point.helpful", "pointQualityId", helpful, "point-helpful"],
        ["point.unhelpful", "pointQualityId", unhelpful, "point-unhelpful"],
        ["post.rating", "ratingId", rating, "endorse"],
      ] as const;
      const sent: unknown[] = [];
      const server = createServer(async (req, res) => {
        let body = "";
        for await (const chunk of req) body += chunk.toString();
        sent.push({ url: req.url, ...JSON.parse(body) });
        res.end();
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      t.after(async () => {
        delete process.env.AC_ANALYTICS_BASE_URL;
        delete process.env.AC_ANALYTICS_POST_ACTIONS_ENABLED;
        delete process.env.AC_ANALYTICS_CLUSTER_ID;
        server.close();
        await once(server, "close");
      });
      const address = server.address();
      assert.ok(address && typeof address === "object");
      process.env.AC_ANALYTICS_BASE_URL = `http://127.0.0.1:${address.port}/`;
      process.env.AC_ANALYTICS_POST_ACTIONS_ENABLED = "true";
      process.env.AC_ANALYTICS_CLUSTER_ID = "copy";
      for (const { name, data } of jobs.slice(start)) {
        if (name !== "delayed-job") continue;
        const job: DelayedJob = JSON.parse(JSON.stringify(data));
        await completed((done) => delayed.process(job, done));
      }
      for (const [name, key, row, action] of actions) {
        const events = await db.AcActivity.findAll({
          where: { post_id: target.id, type: "activity." + name + ".copied" },
        });
        assert.equal(events.length, 1, name);
        const [event] = events;
        assert.equal(event.object?.[key], row.id, name);
        await completed((done) => worker.process({ id: event.id }, done));
        assert.partialDeepStrictEqual(sent.at(-1), {
          url: "/addPostAction/copy",
          postId: target.id,
          action,
          userId: row.user_id,
          user_agent: row.user_agent,
          ipAddress: row.ip_address,
        });
      }
      assert.equal(sent.length, actions.length);
    },
  );
  await ctx.test(
    "a standalone folder copy counts only the content selected for copying",
    async () => {
      const copy = await copyGroup(root.id, community, domain.id, {
        copyPosts: true,
        copyPoints: false,
        skipActivities: true,
      });
      assert.equal(copy.counter_posts, 1);
      assert.equal(copy.counter_points, 0);
      assert.equal(copy.counter_users, 2);
      const nested = await db.Group.findOne({
        where: { in_group_folder_id: copy.id, is_group_folder: true },
        rejectOnEmpty: true,
      });
      assert.equal(nested.counter_posts, 1);
      assert.equal(nested.counter_points, 0);
    },
  );
  await ctx.test(
    "one subgroup can be copied without memberships or voting data and cross-scope targets are rejected",
    async () => {
      const target = await copyCommunityNoUsersNoEndorsementsOneGroup(
        community.id,
        group.id,
        domain.id,
      );
      const [copy] = await target.getGroups();
      assert.equal(copy.in_group_folder_id, null);
      assert.equal(await copy.hasGroupUser(author), false);
      const [proposal] = await copy.getPosts();
      assert.equal(await proposal.countPoints(), 2);
      assert.equal(await proposal.countEndorsements(), 0);
      assert.equal(await proposal.countRatings(), 0);
      assert.equal(proposal.public_data?.ratings, undefined);
      assert.equal(
        await db.AcActivity.count({ where: { post_id: proposal.id } }),
        0,
      );
      assert.equal((await proposal.getPoints())[0].counter_quality_down, 0);
      await assert.rejects(
        copyPost(post.id, copy.id, { toCategoryId: category.id }),
        /outside target/,
      );
      await assert.rejects(
        copyGroup(group.id, target, domain.id, {
          setInGroupFolderId: folder.id,
        }),
        /outside target/,
      );
      await assert.rejects(
        copyCommunityNoUsersNoEndorsementsOneGroup(
          target.id,
          group.id,
          domain.id,
        ),
        /outside source/,
      );
      await assert.rejects(
        copyGroup(folder.id, community, domain.id, {
          setInGroupFolderId: folder.id,
        }),
        /inside source/,
      );
      assert.equal((await post.reload()).category_id, category.id);
    },
  );
}
