import type { Transaction } from "sequelize";
import models from "../../../models/index.cjs";
import { refreshPoint, refreshPost } from "../../../utils/contentCounters.js";

export class ContributionDeletion {
  constructor(
    private readonly transaction: Transaction,
    private readonly userIds: number[],
  ) {}

  async endorsements(postIds?: number[]) {
    const transaction = this.transaction;
    const where = {
      user_id: this.userIds,
      ...(postIds ? { post_id: postIds } : {}),
    };
    const votes = await models.Endorsement.findAll({
      where,
      attributes: ["id", "post_id"],
      transaction,
    });
    if (!votes.length) return;
    await models.Endorsement.update(
      { deleted: true },
      { where: { id: votes.map((v) => v.id) }, transaction },
    );
    for (const id of new Set(votes.map((v) => v.post_id)))
      if (id) await refreshPost(id, transaction);
  }

  private async qualities(pointIds?: number[]) {
    const transaction = this.transaction;
    const where = {
      user_id: this.userIds,
      ...(pointIds ? { point_id: pointIds } : {}),
    };
    const votes = await models.PointQuality.findAll({
      where,
      attributes: ["id", "point_id"],
      transaction,
    });
    if (!votes.length) return;
    await models.PointQuality.update(
      { deleted: true },
      { where: { id: votes.map((v) => v.id) }, transaction },
    );
    for (const id of new Set(votes.map((v) => v.point_id)))
      if (id) await refreshPoint(id, transaction);
  }

  async inGroups(groupIds?: number[]) {
    if (groupIds?.length === 0) return;
    const transaction = this.transaction;
    const scope = groupIds ? { group_id: groupIds } : {};
    if (groupIds) {
      const posts = await models.Post.findAll({
        where: scope,
        attributes: ["id"],
        transaction,
      });
      const points = await models.Point.findAll({
        where: scope,
        attributes: ["id"],
        transaction,
      });
      await this.endorsements(posts.map((row) => row.id));
      await this.qualities(points.map((row) => row.id));
    } else {
      await this.endorsements();
      await this.qualities();
    }
    const options = { where: { user_id: this.userIds, ...scope }, transaction };
    const points = await models.Point.findAll({
      ...options,
      attributes: ["post_id"],
    });
    await models.Point.update({ deleted: true }, options);
    await models.AcActivity.update({ deleted: true }, options);
    await models.Post.update({ deleted: true }, options);
    for (const id of new Set(points.map((point) => point.post_id)))
      if (id) await refreshPost(id, transaction);
  }

  async account(anonymousUserId: number) {
    await this.inGroups();
    const options = {
      where: { user_id: this.userIds },
      transaction: this.transaction,
    };
    await models.Group.update({ user_id: anonymousUserId }, options);
    await models.Community.update(
      { user_id: anonymousUserId, ip_address: "127.0.0.1" },
      options,
    );
  }
}
