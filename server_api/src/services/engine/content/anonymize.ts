import { Op, type Transaction, type WhereOptions } from "sequelize";
import type { Attributes } from "../../../models/attributes.js";
import models from "../../../models/index.cjs";
import {
  discussionLinks,
  selectCommunityGroups,
  withStableContent,
} from "../../../utils/contentSelection.js";
import type { AnonymizationJob } from "../../workers/jobTypes.js";
import {
  directCommunityContent,
  type GroupSelection,
  groupActivities,
  lockContentPoints,
  lockGroupPoints,
  selectGroup,
  targetId,
} from "./target.js";

export class ContentAnonymizer {
  private readonly author;
  private readonly identity;
  constructor(
    private readonly transaction: Transaction,
    anonymousId: number,
  ) {
    this.author = { user_id: anonymousId };
    this.identity = { ...this.author, ip_address: "127.0.0.1" };
  }

  private async activities(
    where: NonNullable<WhereOptions<Attributes["AcActivity"]>>,
    activityModel = models.AcActivity,
  ) {
    await activityModel.update(
      { ...this.author, actor: { userId: this.author.user_id } },
      { where, transaction: this.transaction },
    );
  }

  async itemActivities(
    target: { post_id: number } | { point_id: number },
    user_id: number,
  ) {
    // Moderation has already replaced the author on the item. Other people
    // can still have votes and replies attached to it.
    const where = { ...target, user_id };
    await this.activities(where);
    const options = { where, transaction: this.transaction };
    if ("point_id" in where)
      await models.PointRevision.update(this.identity, options);
    else await models.PostRevision.update(this.author, options);
  }

  private async anonymizePoints(points: { id: number }[]) {
    if (!points.length) return;
    const ids = points.map(({ id }) => id);
    const options = {
      where: { point_id: { [Op.in]: ids } },
      transaction: this.transaction,
    };
    await models.PointQuality.update(this.identity, options);
    await models.PointRevision.update(this.identity, options);
    await models.Point.unscoped().update(this.identity, {
      where: { id: ids, deleted: false },
      transaction: this.transaction,
    });
  }

  async point(id: number, skipActivities?: boolean) {
    const points = await lockContentPoints({ id }, this.transaction, true);
    if (!skipActivities) await this.activities({ point_id: id });
    await this.anonymizePoints(points);
  }

  private async posts(
    where: { id: number } | { group_id: number[] } | { user_id: number },
  ) {
    // A queued whole-post request still applies if moderation has since
    // hidden that post. Keep the normal scope for group and user searches.
    const Post = "id" in where ? models.Post.unscoped() : models.Post;
    const posts = await Post.findAll({
      where,
      transaction: this.transaction,
      attributes: ["id", "data"],
      lock: this.transaction.LOCK.UPDATE,
      order: [["id", "asc"]],
    });
    for (const post of posts)
      if (post.data?.contact)
        await post.update(
          { data: { ...post.data, contact: {} } },
          { transaction: this.transaction },
        );
    const ids = posts.map((post) => post.id);
    if (ids.length)
      await Post.update(this.identity, {
        where: { id: ids },
        transaction: this.transaction,
      });
    return ids;
  }

  private async discussion(post_id: number[], points: { id: number }[]) {
    const options = { where: { post_id }, transaction: this.transaction };
    await models.Endorsement.update(this.identity, options);
    await models.PostRevision.update(this.author, options);
    await this.anonymizePoints(points);
  }

  async post(id: number, skipActivities?: boolean) {
    const post_id = await this.posts({ id });
    // Bulk moderation can block the replies along with the post.
    const points = await lockContentPoints(
      { post_id, deleted: false },
      this.transaction,
      true,
    );
    // Inactive events can be restored later. Match their current discussion
    // without overriding an explicit link to a different post.
    if (!skipActivities)
      await this.activities(
        {
          deleted: false,
          [Op.or]: discussionLinks(
            id,
            points.map(({ id }) => id),
          ),
        },
        models.AcActivity.unscoped(),
      );
    await this.discussion(post_id, points);
  }

  async collection(target: { group_id: number } | { community_id: number }) {
    const transaction = this.transaction;
    const groups: GroupSelection<unknown> =
      "group_id" in target
        ? selectGroup(target.group_id, transaction)
        : await selectCommunityGroups(models, target.community_id, transaction);
    const direct =
      "community_id" in target
        ? [await directCommunityContent(target.community_id, transaction)]
        : [];
    const byGroup = { group_id: groups.ids };
    const post_id = await this.posts(byGroup);
    // Lock direct community news and group discussions in one ID order.
    const { points } = await lockGroupPoints(groups, transaction, {
      where: { [Op.or]: [{ post_id }, byGroup, ...direct] },
      samePosts: async () =>
        post_id.length ===
        (await models.Post.count({ where: byGroup, transaction })),
    });
    const pointIds = points.map(({ id }) => id);
    await this.activities({
      [Op.or]: [groupActivities(groups.ids, post_id, pointIds), ...direct],
    });
    await this.discussion(post_id, points);
  }

  private async userDiscussions(user_id: number) {
    const transaction = this.transaction;
    const selection = { where: { user_id }, raw: true as const, transaction };
    const votes = await models.Endorsement.findAll({
      ...selection,
      attributes: ["post_id"],
    });
    const qualities = await models.PointQuality.findAll({
      ...selection,
      attributes: ["point_id"],
    });
    const points = await models.Point.findAll({
      attributes: ["id", "post_id"],
      where: {
        [Op.or]: [
          { user_id },
          {
            id: qualities.flatMap(({ point_id }) =>
              point_id ? [point_id] : [],
            ),
          },
        ],
      },
      raw: true,
      transaction,
    });
    const parents = new Set(
      [...votes, ...points].flatMap(({ post_id }) =>
        post_id ? [post_id] : [],
      ),
    );
    const lock = {
      attributes: ["id"] as const,
      order: [["id", "asc"]] as const,
      lock: transaction.LOCK.UPDATE,
      raw: true as const,
      transaction,
    };
    // Acquire authored and voted discussions together in ID order before
    // locking replies or changing any votes. Only authored posts are edited.
    if (parents.size)
      await models.Post.findAll({
        ...lock,
        where: { [Op.or]: [{ user_id }, { id: [...parents] }] },
      });
    await this.posts({ user_id });
    if (points.length)
      await models.Point.findAll({
        ...lock,
        where: { id: points.map(({ id }) => id) },
      });
  }

  async user(user_id: number) {
    const options = { where: { user_id }, transaction: this.transaction };
    await this.userDiscussions(user_id);
    await models.Endorsement.update(this.identity, options);
    await models.PointQuality.update(this.identity, options);
    await models.Point.update(this.identity, options);
    await models.PointRevision.update(this.identity, options);
    await models.PostRevision.update(this.author, options);
    await this.activities({ user_id });
    await models.Group.update(this.author, options);
    await models.Community.update(this.identity, options);
  }
}

export async function anonymize(job: AnonymizationJob, anonymousId: number) {
  return withStableContent(models, async (transaction) => {
    const content = new ContentAnonymizer(transaction, anonymousId);
    switch (job.type) {
      case "anonymize-point-activities":
      case "anonymize-post-activities":
        return content.itemActivities(
          job.type === "anonymize-point-activities"
            ? { point_id: targetId(job.pointId, "pointId") }
            : { post_id: targetId(job.postId, "postId") },
          targetId(job.userId, "userId"),
        );
      case "anonymize-point-content":
        return content.point(
          targetId(job.pointId, "pointId"),
          job.skipActivities,
        );
      case "anonymize-post-content":
        return content.post(targetId(job.postId, "postId"), job.skipActivities);
      case "anonymize-group-content":
        return content.collection({
          group_id: targetId(job.groupId, "groupId"),
        });
      case "anonymize-community-content":
        return content.collection({
          community_id: targetId(job.communityId, "communityId"),
        });
      case "anonymize-user-content":
        return content.user(targetId(job.userId, "userId"));
      default:
        throw new Error("Unknown anonymization job");
    }
  });
}
