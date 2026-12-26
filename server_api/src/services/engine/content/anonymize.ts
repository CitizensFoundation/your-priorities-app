import type { Attributes } from "../../../models/attributes.js";
import { Op, type Transaction, type WhereOptions } from "sequelize";
import models from "../../../models/index.cjs";
import type { AnonymizationJob } from "../../workers/jobTypes.js";
import { targetId } from "./target.js";

type Subject =
  | { user_id: number }
  | { post_id: number }
  | { point_id: number }
  | { group_id: number }
  | { community_id: number };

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

  async activities(where: Subject) {
    await models.AcActivity.update(
      { ...this.author, actor: { userId: this.author.user_id } },
      { where, transaction: this.transaction },
    );
  }

  async pointActivities(point_id: number, user_id?: number) {
    await this.activities({ point_id });
    if (!user_id) return;
    await models.PointRevision.update(this.identity, {
      where: { point_id, user_id },
      transaction: this.transaction,
    });
  }

  private async pointDetails(ids: number[]) {
    if (!ids.length) return;
    const options = {
      where: { point_id: { [Op.in]: ids } },
      transaction: this.transaction,
    };
    await models.PointQuality.update(this.identity, options);
    await models.PointRevision.update(this.identity, options);
  }

  async point(id: number, skipActivities?: boolean) {
    if (!skipActivities) await this.activities({ point_id: id });
    await this.pointDetails([id]);
    await models.Point.update(this.identity, {
      where: { id },
      transaction: this.transaction,
    });
  }

  private async posts(
    where: { id: number } | { group_id: number } | { user_id: number },
  ) {
    const options = { where, transaction: this.transaction };
    const posts = await models.Post.findAll({
      ...options,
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
      await models.Post.update(this.identity, {
        where: { id: ids },
        transaction: this.transaction,
      });
    return ids;
  }

  async collection(
    where: { id: number } | { group_id: number },
    skipActivities?: boolean,
  ) {
    if (!skipActivities)
      await this.activities("id" in where ? { post_id: where.id } : where);
    const ids = await this.posts(where);
    const post_id = { [Op.in]: ids };
    const transaction = this.transaction;
    await models.Endorsement.update(this.identity, {
      where: { post_id },
      transaction,
    });
    await models.PostRevision.update(this.author, {
      where: { post_id },
      transaction,
    });
    const pointWhere =
      "id" in where ? { post_id } : { [Op.or]: [{ post_id }, where] };
    await this.points(pointWhere);
  }

  private async points(where: WhereOptions<Attributes["Point"]>) {
    const transaction = this.transaction;
    const points = await models.Point.findAll({
      where,
      attributes: ["id"],
      transaction,
    });
    const ids = points.map((point) => point.id);
    if (!ids.length) return;
    await this.pointDetails(ids);
    await models.Point.update(this.identity, {
      where: { id: ids },
      transaction,
    });
  }

  async community(community_id: number) {
    await this.activities({ community_id });
    const groups = await models.Group.findAll({
      where: { community_id },
      attributes: ["id"],
      transaction: this.transaction,
      order: [["id", "asc"]],
    });
    for (const group of groups) await this.collection({ group_id: group.id });
    await this.points({ community_id, group_id: null, post_id: null });
  }

  async user(user_id: number) {
    const options = { where: { user_id }, transaction: this.transaction };
    await models.Endorsement.update(this.identity, options);
    await models.PointQuality.update(this.identity, options);
    await models.Point.update(this.identity, options);
    await models.PointRevision.update(this.identity, options);
    await models.PostRevision.update(this.author, options);
    await this.activities({ user_id });
    await this.posts({ user_id });
    await models.Group.update(this.author, options);
    await models.Community.update(this.identity, options);
  }
}

export async function anonymize(job: AnonymizationJob, anonymousId: number) {
  return models.sequelize.transaction(async (transaction) => {
    const content = new ContentAnonymizer(transaction, anonymousId);
    switch (job.type) {
      case "anonymize-point-activities":
        return content.pointActivities(
          targetId(job.pointId, "pointId"),
          job.userId ? targetId(job.userId, "userId") : undefined,
        );
      case "anonymize-point-content":
        return content.point(
          targetId(job.pointId, "pointId"),
          job.skipActivities,
        );
      case "anonymize-post-activities":
        return content.activities({ post_id: targetId(job.postId, "postId") });
      case "anonymize-post-content":
        return content.collection(
          { id: targetId(job.postId, "postId") },
          job.skipActivities,
        );
      case "anonymize-group-content":
        return content.collection({
          group_id: targetId(job.groupId, "groupId"),
        });
      case "anonymize-community-content":
        return content.community(targetId(job.communityId, "communityId"));
      case "anonymize-user-content":
        return content.user(targetId(job.userId, "userId"));
      default:
        throw new Error("Unknown anonymization job");
    }
  });
}
