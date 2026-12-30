import { updateMovedFeeds } from "../news_feeds/feedRanges.js";
import { dynamicRecommendation } from "../news_feeds/news_feeds_utils.js";
import { recountMovedGroups } from "../content/membershipCounters.js";
import type { Editable } from "../../../models/queries.js";
import { Op, type Transaction } from "sequelize";
import type { Group, Post } from "../../../models/instances.js";
import { discussionLinks } from "../../../utils/contentSelection.js";
import {
  lockFolders,
  parentFolders,
} from "../../../utils/groupFolderCounters.js";
import models from "../../../models/index.cjs";

function replies(post_id: number | number[]) {
  return { post_id, deleted: false };
}

// Batch callers acquire all post locks first, then lock every reply they
// will move, including those still awaiting moderation, before any groups.
export async function lockMovePoints(
  postIds: number[],
  transaction: Transaction,
) {
  if (!postIds.length) return;
  await models.Point.unscoped().findAll({
    attributes: ["id"],
    where: replies(postIds),
    order: [["id", "asc"]],
    lock: transaction.LOCK.UPDATE,
    raw: true,
    transaction,
  });
}

type MoveLocation = { community_id: number; domain_id: number };

/** Read ancestry in a separate statement after the group locks. A join
 * in the locking query can retain the domain from before a concurrent move.
 * Even a sibling move can change parent totals by repairing a reply.
 * Take write locks up front for moves, after the affected folders. */
export async function lockMoveLocation(
  destinationCommunityId: number,
  movingGroups: readonly Pick<Group, "community_id" | "in_group_folder_id">[],
  transaction: Transaction,
): Promise<MoveLocation | undefined> {
  const ids = new Set([destinationCommunityId]);
  for (const group of movingGroups) {
    if (!group.community_id) return;
    ids.add(group.community_id);
  }
  await lockFolders(parentFolders(movingGroups), transaction);
  const communities = await models.Community.findAll({
    where: { id: [...ids] },
    attributes: ["id", "domain_id"],
    include: [{ model: models.Domain, required: true, attributes: [] }],
    order: [["id", "asc"]],
    lock: {
      level: movingGroups.length
        ? transaction.LOCK.NO_KEY_UPDATE
        : transaction.LOCK.SHARE,
      of: models.Community,
    },
    transaction,
  });
  if (communities.length !== ids.size) return;
  const target = communities.find((row) => row.id === destinationCommunityId);
  if (!target?.domain_id) return;
  return { community_id: target.id, domain_id: target.domain_id };
}

type Discussion = Editable<Post, "id" | "group_id">;
type Destination = MoveLocation & { group_id: number };

export async function movePost(
  post: Discussion,
  target: Destination,
  transaction: Transaction,
) {
  const batch = new PostMoves(transaction);
  await batch.move(post, target);
  await batch.finish();
}

/** All callers acquire post, reply and group locks before moving a batch.
 * Refresh shared ancestors and saved feed intervals only once, in that order. */
export class PostMoves {
  private readonly groups = new Set<number>();
  private readonly postsWithActivities = new Map<
    number,
    Destination & { activityIds: number[] }
  >();

  constructor(private readonly transaction: Transaction) {}

  async move(post: Discussion, target: Destination) {
    const { transaction } = this;
    if (post.group_id !== target.group_id) {
      if (post.group_id) this.groups.add(post.group_id);
      this.groups.add(target.group_id);
      await post.update(
        { group_id: target.group_id, category_id: null },
        { transaction },
      );
    }
    const [, moved] = await models.Point.unscoped().update(target, {
      where: replies(post.id),
      returning: ["id"],
      transaction,
    });
    // Inactive activities can be restored after the discussion moves.
    const [, activities] = await models.AcActivity.unscoped().update(target, {
      where: {
        deleted: false,
        [Op.or]: discussionLinks(
          post.id,
          moved.map(({ id }) => id),
        ),
      },
      returning: ["id"],
      transaction,
    });
    if (activities.length)
      this.postsWithActivities.set(post.id, {
        ...target,
        activityIds: activities.map(({ id }) => id),
      });
  }

  async finish({ recountGroups = true } = {}) {
    if (recountGroups && this.groups.size)
      await recountMovedGroups([...this.groups], this.transaction);
    if (!this.postsWithActivities.size) return;
    // Saves take a shared feed lock before pruning dynamic items. Take
    // every destination lock before touching those same rows in a swap.
    const moves = [...this.postsWithActivities.values()];
    await updateMovedFeeds(
      "post_id",
      moves.flatMap((row) => row.activityIds),
      moves,
      this.transaction,
    );
    for (const { activityIds, ...target } of moves) {
      await models.AcNewsFeedItem.update(
        { deleted: true },
        {
          where: {
            ...dynamicRecommendation,
            ac_activity_id: activityIds,
            [Op.or]: [
              { group_id: { [Op.ne]: target.group_id } },
              { community_id: { [Op.ne]: target.community_id } },
              { domain_id: { [Op.ne]: target.domain_id } },
            ],
          },
          transaction: this.transaction,
        },
      );
    }
  }
}
