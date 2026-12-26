import assert from "node:assert/strict";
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
  const { client, domain, community, group, author, post, point } =
    await deletionFixture(fixture, "complete-copy");
  const folder = await db.Group.create({
    name: "Folder",
    is_group_folder: true,
    community_id: community.id,
    access: 0,
  });
  await group.update({ in_group_folder_id: folder.id });
  await community.addCommunityUser(author);
  await group.addGroupUser(author);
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
      assert.equal((await parent.getPointQualities())[0].value, -1);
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
