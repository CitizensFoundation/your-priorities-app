import type { Database } from "../models/types.js";
import { Op, type Transaction } from "sequelize";
import { CommandError } from "./command.js";
import { ordinaryGroup } from "../utils/contentSelection.js";
import { ContentChanged, withStableContent } from "./contentSelection.js";

async function lockGroups(
  db: Database,
  ids: number[],
  recount: boolean,
  transaction: Transaction,
) {
  // A recount writes every ordinary sibling. Discover those communities
  // without SHARE locks, then lock the complete set once in global ID order.
  const selected = recount
    ? await db.Group.findAll({
        where: { id: ids },
        attributes: ["id", "community_id"],
        transaction,
      })
    : [];
  // Only lock destinations discovered in this pass, so a group appearing
  // mid-batch cannot introduce a community whose siblings we never selected.
  const requested = recount ? selected.map((group) => group.id) : ids;
  const communities = new Set(
    selected.flatMap((group) =>
      group.community_id ? [group.community_id] : [],
    ),
  );
  const groups = await db.Group.findAll({
    where: {
      [Op.or]: [
        { id: requested },
        { community_id: [...communities], ...ordinaryGroup },
      ],
    },
    attributes: ["id", "community_id", "is_group_folder", "in_group_folder_id"],
    order: [["id", "asc"]],
    lock: transaction.LOCK.NO_KEY_UPDATE,
    transaction,
  });
  const byId = new Map(groups.map((group) => [group.id, group]));
  if (
    selected.some(
      (group) => byId.get(group.id)?.community_id !== group.community_id,
    )
  )
    throw new ContentChanged();
  return byId;
}

export async function movePosts(
  db: Database,
  changes: { id: number; group_id: number }[],
  recount: boolean,
) {
  if (!changes.length) return 0;
  const { lockMovePoints, PostMoves } =
    await import("../services/engine/posts/movePost.js");
  const { lockFolders, parentFolders, refreshLockedFolder } =
    await import("../utils/groupFolderCounters.js");
  const { refreshCommunityGroups } =
    await import("../utils/contentCounters.js");
  return withStableContent(db, async (transaction) => {
    const postIds = [...new Set(changes.map(({ id }) => id))];
    const posts = await db.Post.findAll({
      where: { id: postIds },
      attributes: ["id", "group_id", "category_id"],
      order: [["id", "asc"]],
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (posts.length !== postIds.length)
      throw new CommandError("Post not found");
    const byId = new Map(posts.map((post) => [post.id, post]));
    await lockMovePoints(postIds, transaction);
    const groupIds = new Set(changes.map(({ group_id }) => group_id));
    if (recount)
      for (const post of posts) if (post.group_id) groupIds.add(post.group_id);
    const groups = await lockGroups(db, [...groupIds], recount, transaction);
    // Match the removal worker's lock order even though this command
    // refreshes each community's complete set of ordinary groups.
    const folders = recount
      ? await lockFolders(parentFolders(groups.values()), transaction)
      : [];
    const byCommunity = Map.groupBy(
      groups.values(),
      (group) => group.community_id,
    );
    const communityIds = [...byCommunity.keys()].filter((id) => id !== null);
    const communities = await db.Community.findAll({
      where: { id: communityIds },
      attributes: ["id", "domain_id", "configuration"],
      include: [{ model: db.Domain, attributes: ["id"], required: true }],
      order: [["id", "asc"]],
      lock: { level: transaction.LOCK.NO_KEY_UPDATE, of: db.Community },
      transaction,
    });
    if (recount) {
      // Locked siblings cannot leave, but another group could have joined
      // while we waited. Retry from the posts instead of locking it here.
      const current = await db.Group.findAll({
        where: { community_id: communityIds, ...ordinaryGroup },
        attributes: ["id", "community_id"],
        raw: true,
        transaction,
      });
      if (
        current.some(
          (row) => groups.get(row.id)?.community_id !== row.community_id,
        )
      )
        throw new ContentChanged();
    }
    const parents = new Map(
      communities.map((community) => [community.id, community]),
    );
    const batch = new PostMoves(transaction);
    for (const { id, group_id } of changes) {
      const group = groups.get(group_id);
      const community = group?.community_id
        ? parents.get(group.community_id)
        : undefined;
      if (!community?.Domain)
        throw new CommandError(
          "Missing destination group, community or domain",
        );
      if (group?.is_group_folder)
        throw new CommandError("Cannot move a post into a group folder");
      const target = {
        group_id,
        community_id: community.id,
        domain_id: community.Domain.id,
      };
      await batch.move(byId.get(id)!, target);
      await db.Endorsement.update(
        { group_id },
        { where: { post_id: id }, transaction },
      );
    }
    // Compute the roll-up across all groups, once per affected community.
    if (recount)
      await refreshCommunityGroups(
        communities.map((community) => ({
          community,
          groups: (byCommunity.get(community.id) ?? []).filter(
            (group) => !group.is_group_folder,
          ),
        })),
        transaction,
      );
    for (const folder of folders)
      await refreshLockedFolder(folder, transaction, false);
    await batch.finish({ recountGroups: false });
    return changes.length;
  });
}
