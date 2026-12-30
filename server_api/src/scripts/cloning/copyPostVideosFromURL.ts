import type { Database } from "../../models/types.js";
import { type Args, positiveInt, CommandError, runReport } from "../command.js";
import { applyBatch, managedGroup } from "./admin.js";
import { linkTo } from "../csvInput.js";

export async function copyPostVideosFromURL(
  db: Database,
  [actor, source, base]: Args,
) {
  return applyBatch(db, actor, source, 2, async (scope, rows) => {
    const { transaction } = scope;
    const pairs = rows.map(
      ([from, to]) =>
        [positiveInt(from, "post ID"), positiveInt(to, "post ID")] as const,
    );
    // A later row can reference an earlier post. Lock the complete batch
    // before any group, then preserve CSV order for chained copies.
    const ids = new Set(pairs.flat());
    const posts = await db.Post.findAll({
      where: { id: [...ids] },
      attributes: ["id", "group_id", "cover_media_type"],
      order: [["id", "asc"]],
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (posts.length !== ids.size)
      throw new CommandError("Post or group not found");
    const groups = new Set<number>();
    for (const post of posts) {
      if (!post.group_id) throw new CommandError("Post or group not found");
      groups.add(post.group_id);
    }
    for (const id of [...groups].sort((a, b) => a - b))
      await managedGroup(scope, String(id));

    const byId = new Map(posts.map((post) => [post.id, post]));
    const links = [];
    for (const [from, to] of pairs) {
      const original = byId.get(from)!;
      const target = byId.get(to)!;
      const videos = await original.getPostVideos({
        attributes: ["id"],
        joinTableAttributes: [],
        transaction,
      });
      if (!videos.length) continue;
      await target.addPostVideos(
        videos.map((video) => video.id),
        { transaction },
      );
      await target.update({ cover_media_type: "video" }, { transaction });
      links.push(linkTo(base, "post", target.id));
    }
    return links;
  });
}
if (import.meta.main) await runReport(copyPostVideosFromURL);
