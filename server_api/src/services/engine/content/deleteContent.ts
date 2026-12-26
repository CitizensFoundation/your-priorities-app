import type { Transaction } from "sequelize";
import models from "../../../models/index.cjs";
import type { DeletionJob, JobPayloads } from "../../workers/jobTypes.js";
import { countCommunity, countGroup } from "./membershipCounters.js";
import { targetId } from "./target.js";

/** Soft-delete dependent content. The controller decides whether to also hide the parent. */
export class ContentDeletion {
  readonly updates: JobPayloads["process-similarities"][] = [];
  constructor(private readonly transaction: Transaction) {}

  async point(job: DeletionJob) {
    const point_id = targetId(job.pointId, "pointId");
    const options = { where: { point_id }, transaction: this.transaction };
    if (!job.skipActivities || job.type === "delete-point-activities")
      await models.AcActivity.update({ deleted: true }, options);
    if (job.type === "delete-point-activities")
      await models.PointRevision.update({ deleted: true }, options);
    await models.PointQuality.update({ deleted: true }, options);
  }

  async post(job: DeletionJob) {
    const post_id = targetId(job.postId, "postId");
    const transaction = this.transaction;
    if (job.type === "delete-post-activities") {
      const options = { where: { post_id }, transaction };
      await models.AcActivity.update({ deleted: true }, options);
      await models.Endorsement.update({ deleted: true }, options);
      return;
    }
    await this.discussion([post_id], job.skipActivities);
    if (job.resetCounters) {
      const post = await models.Post.findByPk(post_id, {
        attributes: ["id", "group_id"],
        transaction,
      });
      if (!post) return;
      await post.update(
        {
          counter_endorsements_up: 0,
          counter_endorsements_down: 0,
          counter_points: 0,
        },
        { transaction },
      );
      if (post.group_id) await countGroup(post.group_id, transaction, false);
    }
  }

  private async discussion(ids: number[], skipActivities = false) {
    if (!ids.length) return;
    const options = { where: { post_id: ids }, transaction: this.transaction };
    if (!skipActivities)
      await models.AcActivity.update({ deleted: true }, options);
    const points = await models.Point.findAll({
      ...options,
      attributes: ["id"],
    });
    const pointIds = points.map((point) => point.id);
    if (pointIds.length) {
      await models.PointQuality.update(
        { deleted: true },
        { where: { point_id: pointIds }, transaction: this.transaction },
      );
      await models.Point.update(
        { deleted: true },
        { where: { id: pointIds }, transaction: this.transaction },
      );
      for (const pointId of pointIds)
        this.updates.push({ type: "update-collection", pointId });
    }
    await models.Endorsement.update({ deleted: true }, options);
  }

  async group(group_id: number, resetCounters = false) {
    const transaction = this.transaction;
    const options = { where: { group_id }, transaction };
    await models.AcActivity.update({ deleted: true }, options);
    const posts = await models.Post.findAll({ ...options, attributes: ["id"] });
    const ids = posts.map((post) => post.id);
    await this.discussion(ids, true);
    if (ids.length)
      await models.Post.update(
        { deleted: true },
        { where: { id: ids }, transaction },
      );
    for (const postId of ids)
      this.updates.push({ type: "update-collection", postId });
    if (resetCounters) {
      const group = await models.Group.unscoped().findByPk(group_id, {
        transaction,
        attributes: ["id", "community_id"],
      });
      if (!group) return;
      await group.update(
        { counter_posts: 0, counter_points: 0, counter_users: 0 },
        { transaction },
      );
      if (group.community_id)
        await countCommunity(group.community_id, transaction, false);
    }
  }

  async community(job: DeletionJob) {
    const community_id = targetId(job.communityId, "communityId");
    const transaction = this.transaction;
    const options = { where: { community_id }, transaction };
    await models.AcActivity.update({ deleted: true }, options);
    const groups = await models.Group.findAll({
      ...options,
      attributes: ["id"],
      order: [["id", "asc"]],
    });
    for (const { id: groupId } of groups) {
      await this.group(groupId);
      this.updates.push({ type: "update-collection", groupId });
    }
    if (job.resetCounters)
      await models.Community.update(
        {
          counter_posts: 0,
          counter_points: 0,
          counter_groups: 0,
          counter_users: 0,
        },
        { where: { id: community_id }, transaction },
      );
    await models.Group.update(
      { deleted: true },
      { where: { id: groups.map((group) => group.id) }, transaction },
    );
  }
}
