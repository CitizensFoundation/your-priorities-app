import type { Database } from "../models/types.js";
import { CommandError } from "./command.js";

export async function movePosts(
  db: Database,
  changes: { id: number; group_id: number }[],
  recount: boolean,
) {
  const { movePost } = await import("../services/engine/posts/movePost.js");
  const { refreshCommunity } = await import("../utils/contentCounters.js");
  return db.sequelize.transaction(async (transaction) => {
    const communities = new Set<number>();
    for (const { id, group_id } of changes) {
      const group = await db.Group.findByPk(group_id, {
        attributes: ["id"],
        transaction,
        lock: transaction.LOCK.SHARE,
        include: [
          {
            model: db.Community,
            attributes: ["id", "domain_id"],
            required: true,
            include: [{ model: db.Domain, attributes: ["id"], required: true }],
          },
        ],
      });
      if (!group?.Community?.Domain)
        throw new CommandError(
          "Missing destination group, community or domain",
        );
      const post = await db.Post.findByPk(id, {
        transaction,
        lock: true,
        attributes: ["id", "group_id"],
      });
      if (!post) throw new CommandError("Post not found");
      if (recount && post.group_id) {
        const source = await db.Group.findByPk(post.group_id, {
          attributes: ["community_id"],
          transaction,
        });
        if (source?.community_id) communities.add(source.community_id);
      }
      const target = {
        group_id,
        community_id: group.Community.id,
        domain_id: group.Community.Domain.id,
      };
      await movePost(post, target, transaction);
      await db.Endorsement.update(
        { group_id },
        { where: { post_id: id }, transaction },
      );
      communities.add(target.community_id);
    }
    // Compute the roll-up across all groups, once per affected community.
    if (recount)
      for (const communityId of communities)
        await refreshCommunity(communityId, transaction);
    return changes.length;
  });
}
