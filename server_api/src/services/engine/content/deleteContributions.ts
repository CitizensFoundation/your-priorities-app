import { isDeepStrictEqual } from "node:util";
import type { Transaction } from "sequelize";
import models from "../../../models/index.cjs";
import { ContentChanged } from "../../../utils/contentSelection.js";
import { refreshPoint, refreshPost } from "../../../utils/contentCounters.js";

function parentIds(ids: (number | null)[]) {
  return new Set(ids.filter((id) => id !== null));
}

interface ParentScope {
  groupIds?: number[];
  owned: number[];
  recount?: Iterable<number>;
}

export class ContributionDeletion {
  constructor(
    private readonly transaction: Transaction,
    private readonly userIds: number[],
  ) {}

  private async lockParents(
    kind: "Post" | "Point",
    voteParents: (number | null)[],
    { groupIds, owned, recount = [] }: ParentScope,
  ) {
    const affected = parentIds([...voteParents, ...recount]);
    if (!affected.size && !owned.length) return [];
    const { transaction } = this;
    // PostgreSQL rechecks group_id after waiting for a move to commit.
    // Only the parents returned here are safe to modify or recount.
    const options = {
      attributes: ["id"] as const,
      where: {
        id: [...new Set([...affected, ...owned])],
        ...(groupIds && { group_id: groupIds }),
      },
      order: [["id", "asc"]] as const,
      lock: transaction.LOCK.UPDATE,
      raw: true as const,
      transaction,
    };
    const locked =
      kind === "Post"
        ? await models.Post.unscoped().findAll(options)
        : await models.Point.unscoped().findAll(options);
    const held = new Set(locked.map(({ id }) => id));
    // If a selected parent left while we waited, a later move back could
    // make the selection look unchanged even though its lock is missing.
    if (
      groupIds &&
      [...owned, ...voteParents].some((id) => id !== null && !held.has(id))
    )
      throw new ContentChanged();
    return [...held].filter((id) => affected.has(id));
  }

  private selectEndorsements(postIds?: number[], groupIds?: number[]) {
    return models.Endorsement.findAll({
      where: { user_id: this.userIds, ...(postIds && { post_id: postIds }) },
      include: groupIds
        ? [
            {
              model: models.Post,
              attributes: [],
              required: true,
              where: { group_id: groupIds },
            },
          ]
        : [],
      attributes: ["id", "post_id"],
      order: [["id", "asc"]],
      raw: true,
      transaction: this.transaction,
    });
  }

  private async removeEndorsements(ids: number[], postIds?: number[]) {
    if (!ids.length) return;
    await models.Endorsement.update(
      { deleted: true },
      {
        where: {
          id: ids,
          user_id: this.userIds,
          ...(postIds && { post_id: postIds }),
        },
        transaction: this.transaction,
      },
    );
  }

  async endorsements(postIds?: number[]) {
    const votes = await this.selectEndorsements(postIds);
    const affected = await this.lockParents(
      "Post",
      votes.map((vote) => vote.post_id),
      { owned: [] },
    );
    await this.removeEndorsements(
      votes.map((vote) => vote.id),
      postIds,
    );
    for (const id of affected) await refreshPost(id, this.transaction);
  }

  private async selectContributions(groupIds?: number[]) {
    // Read only the selected members' contributions. Resolve votes through
    // their parents because group keys on votes can be stale.
    const options = {
      transaction: this.transaction,
      raw: true as const,
      order: [["id", "asc"]] as const,
    };
    const where = {
      user_id: this.userIds,
      ...(groupIds && { group_id: groupIds }),
    };
    const posts = await models.Post.findAll({
      ...options,
      where,
      attributes: ["id"],
    });
    const points = await models.Point.findAll({
      ...options,
      where,
      attributes: ["id", "post_id"],
    });
    const endorsements = await this.selectEndorsements(undefined, groupIds);
    const qualities = await models.PointQuality.findAll({
      ...options,
      where: { user_id: this.userIds },
      include: groupIds
        ? [
            {
              model: models.Point,
              attributes: [],
              required: true,
              where: { group_id: groupIds },
            },
          ]
        : [],
      attributes: ["id", "point_id"],
    });
    return {
      posts: posts.map((row) => row.id),
      points,
      endorsements,
      qualities,
    };
  }

  async inGroups(groupIds?: number[], lockCollection?: () => Promise<void>) {
    if (groupIds?.length === 0) return lockCollection?.();
    const transaction = this.transaction;
    const selected = await this.selectContributions(groupIds);
    const { posts, points, endorsements, qualities } = selected;
    const pointIds = points.map((row) => row.id);
    // Match HTTP voting and moves: posts, points, then the collection.
    const affectedPosts = await this.lockParents(
      "Post",
      endorsements.map((vote) => vote.post_id),
      {
        groupIds,
        owned: posts,
        recount: parentIds(points.map((row) => row.post_id)),
      },
    );
    const affectedPoints = await this.lockParents(
      "Point",
      qualities.map((vote) => vote.point_id),
      { groupIds, owned: pointIds },
    );
    await lockCollection?.();
    // A move can replace a discussion with another, even when the totals
    // and collection hierarchy stay the same. Retry before touching any
    // activities or memberships, without taking new locks out of order.
    if (
      groupIds &&
      !isDeepStrictEqual(selected, await this.selectContributions(groupIds))
    )
      throw new ContentChanged();

    await this.removeEndorsements(
      endorsements.map((vote) => vote.id),
      groupIds && affectedPosts,
    );
    if (qualities.length) {
      await models.PointQuality.update(
        { deleted: true },
        {
          where: {
            id: qualities.map((vote) => vote.id),
            user_id: this.userIds,
            ...(groupIds && { point_id: affectedPoints }),
          },
          transaction,
        },
      );
      for (const id of affectedPoints) await refreshPoint(id, transaction);
    }
    const where = {
      user_id: this.userIds,
      ...(groupIds && { group_id: groupIds }),
    };
    if (pointIds.length)
      await models.Point.update(
        { deleted: true },
        { where: { ...where, id: pointIds }, transaction },
      );
    await models.AcActivity.update({ deleted: true }, { where, transaction });
    if (posts.length)
      await models.Post.update(
        { deleted: true },
        { where: { ...where, id: posts }, transaction },
      );
    for (const id of affectedPosts) await refreshPost(id, transaction);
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
