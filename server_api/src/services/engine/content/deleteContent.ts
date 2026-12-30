import { Op, type Transaction } from "sequelize";
import models from "../../../models/index.cjs";
import { groupPostSelection } from "../../../utils/contentCounters.js";
import {
  discussionLinks,
  groupPointScope,
  selectCommunityGroups,
} from "../../../utils/contentSelection.js";
import {
  parentFolders,
  refreshFolders,
  refreshLockedFolder,
} from "../../../utils/groupFolderCounters.js";
import type { DeletionJob, JobPayloads } from "../../workers/jobTypes.js";
import {
  countCommunity,
  countDomain,
  countGroup,
} from "./membershipCounters.js";
import {
  directCommunityContent,
  type GroupSelection,
  groupActivities,
  lockContentPoints,
  lockGroupPoints,
  selectGroup,
  targetId,
} from "./target.js";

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
    // The controller may already have soft-deleted the parent.
    const post = await models.Post.unscoped().findByPk(post_id, {
      attributes: ["id", "group_id", "deleted", "status"],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (job.type === "delete-post-activities") {
      const options = { where: { post_id }, transaction };
      await models.AcActivity.update({ deleted: true }, options);
      await models.Endorsement.update({ deleted: true }, options);
      return;
    }
    const replies = await lockContentPoints({ post_id }, transaction);
    await this.discussion(
      [post_id],
      replies.map(({ id }) => id),
      job.skipActivities,
    );
    if (
      job.resetCounters &&
      post &&
      !post.deleted &&
      post.status === "published"
    ) {
      await post.update(
        {
          counter_endorsements_up: 0,
          counter_endorsements_down: 0,
          counter_points: 0,
        },
        { transaction },
      );
      if (post.group_id) {
        const communityId = await countGroup(post.group_id, transaction, false);
        await this.recountParents(communityId);
      }
    }
  }

  private async recountParents(communityId: number | null | undefined) {
    if (!communityId) return;
    const domainId = await countCommunity(communityId, this.transaction, false);
    if (domainId) await countDomain(domainId, this.transaction, false);
  }

  private async discussion(
    ids: number[],
    pointIds: number[],
    skipActivities = false,
  ) {
    const options = { where: { post_id: ids }, transaction: this.transaction };
    if (ids.length && !skipActivities)
      await models.AcActivity.update({ deleted: true }, options);
    if (pointIds.length) {
      await models.PointQuality.update(
        { deleted: true },
        { where: { point_id: pointIds }, transaction: this.transaction },
      );
      // IDs come from the locked selection, which can include the initial
      // blocked reply of a submission awaiting review.
      await models.Point.unscoped().update(
        { deleted: true },
        {
          where: { id: pointIds, deleted: false },
          transaction: this.transaction,
        },
      );
      for (const pointId of pointIds)
        this.updates.push({ type: "update-collection", pointId });
    }
    if (ids.length) await models.Endorsement.update({ deleted: true }, options);
  }

  private async groupPosts(groupIds: number[], lock: boolean) {
    const transaction = this.transaction;
    // The controller may already have soft-deleted the group. Read its
    // configuration without locking it until all discussions are locked.
    const legacy = await models.Group.unscoped().findAll({
      attributes: ["id"],
      where: {
        id: groupIds,
        configuration: { [Op.contains]: { allPostsBlockedByDefault: true } },
      },
      raw: true,
      transaction,
    });
    const { posts } = groupPostSelection(
      groupIds,
      legacy.map(({ id }) => id),
    );
    return models.Post.unscoped().findAll({
      where: posts,
      attributes: ["id", "status"],
      order: [["id", "asc"]],
      raw: true,
      lock: lock ? transaction.LOCK.UPDATE : undefined,
      transaction,
    });
  }

  private async lockDiscussions<T>(groups: GroupSelection<T>) {
    const transaction = this.transaction;
    const groupIds = groups.ids;
    const posts = await this.groupPosts(groupIds, true);
    const ids = posts.map((post) => post.id);
    const submissions = posts
      .filter((post) => post.status === "blocked")
      .map((post) => post.id);
    const { points, parent } = await lockGroupPoints(groups, transaction, {
      includeUnpublished: true,
      where: {
        deleted: false,
        [Op.or]: [
          {
            [Op.and]: [{ status: "published" }, groupPointScope(groupIds, ids)],
          },
          { post_id: submissions },
        ],
      },
      samePosts: async () => {
        // The legacy submission setting can change in either direction.
        // Compare identities, since even equal totals can hide a swap.
        const current = await this.groupPosts(groupIds, false);
        return (
          current.length === ids.length &&
          current.every(({ id }, index) => id === ids[index])
        );
      },
    });
    return { ids, submissions, points, parent };
  }

  private async groupDiscussions<T>(groups: GroupSelection<T>) {
    const transaction = this.transaction;
    const groupIds = groups.ids;
    const { ids, submissions, points, parent } =
      await this.lockDiscussions(groups);
    const pending = new Set(submissions);
    const pointIds: number[] = [],
      standalone: number[] = [],
      submissionPoints: number[] = [];
    for (const point of points) {
      pointIds.push(point.id);
      if (point.post_id === null) standalone.push(point.id);
      else if (pending.has(point.post_id)) submissionPoints.push(point.id);
    }
    const links = discussionLinks(submissions, submissionPoints);
    // Awaiting-review submissions can own inactive events and a blocked
    // first point. Keep the existing scope for ordinary group content.
    await models.AcActivity.unscoped().update(
      { deleted: true },
      {
        where: {
          deleted: false,
          [Op.and]: [
            groupActivities(groupIds, ids, pointIds),
            { [Op.or]: [{ status: "active" }, ...links] },
          ],
        },
        transaction,
      },
    );
    if (submissions.length) {
      await models.PostRevision.update(
        { deleted: true },
        { where: { post_id: submissions }, transaction },
      );
      await models.Rating.update(
        { deleted: true },
        { where: { [Op.or]: links }, transaction },
      );
    }
    const revisions = [...standalone, ...submissionPoints];
    if (revisions.length)
      await models.PointRevision.update(
        { deleted: true },
        { where: { point_id: revisions }, transaction },
      );
    await this.discussion(ids, pointIds, true);
    if (ids.length)
      await models.Post.unscoped().update(
        { deleted: true },
        { where: { id: ids, group_id: groupIds, deleted: false }, transaction },
      );
    for (const postId of ids)
      this.updates.push({ type: "update-collection", postId });
    return parent;
  }

  async group(group_id: number, resetCounters = false) {
    const transaction = this.transaction;
    const group = await this.groupDiscussions(
      selectGroup(group_id, transaction),
    );
    if (!resetCounters) return;
    // Clearing a folder only deletes content attached directly to it.
    // Its surviving children still contribute to every live ancestor.
    if (group.is_group_folder && !group.deleted)
      await refreshLockedFolder(group, transaction, false);
    else
      await group.update(
        {
          counter_posts: 0,
          counter_points: 0,
          ...(group.deleted && { counter_users: 0 }),
        },
        { transaction },
      );
    // Clearing discussions keeps members. Removing the group also removes
    // its whole subtree from the ancestors' distinct membership counts.
    if (group.in_group_folder_id)
      await refreshFolders(parentFolders([group]), transaction, group.deleted);
    await this.recountParents(group.community_id);
  }

  async community(job: DeletionJob) {
    const community_id = targetId(job.communityId, "communityId");
    const transaction = this.transaction;
    const groups = await selectCommunityGroups(
      models,
      community_id,
      transaction,
    );
    const groupIds = groups.ids;
    await this.groupDiscussions(groups);
    // A stale community key cannot override a group's current ownership.
    // Only standalone community news and ungrouped events remain here.
    await models.AcActivity.update(
      { deleted: true },
      {
        where: await directCommunityContent(community_id, transaction),
        transaction,
      },
    );
    for (const groupId of groupIds) {
      this.updates.push({ type: "update-collection", groupId });
    }
    await models.Group.update(
      { deleted: true },
      { where: { id: groupIds, community_id }, transaction },
    );
    if (job.resetCounters) {
      const [, [community]] = await models.Community.update(
        {
          counter_posts: 0,
          counter_points: 0,
          counter_groups: 0,
          counter_users: 0,
        },
        { where: { id: community_id }, transaction, returning: ["domain_id"] },
      );
      if (community?.domain_id)
        await countDomain(community.domain_id, transaction, false);
    }
  }
}
