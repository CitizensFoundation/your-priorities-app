import type { Database } from "../../models/types.js";
import { type Args, positiveInt, CommandError, runReport } from "../command.js";
import { applyRows, managedGroup } from "./admin.js";
import { linkTo } from "../csvInput.js";
export async function copyPostVideosFromURL(
  db: Database,
  [actor, source, base]: Args,
) {
  return applyRows(db, actor, source, 2, async (scope, [from, to]) => {
    const { transaction } = scope;
    const load = async (value: string) => {
      const post = await db.Post.findByPk(positiveInt(value, "post ID"), {
        attributes: ["id", "group_id", "cover_media_type"],
        transaction,
        lock: true,
      });
      if (!post?.group_id) throw new CommandError("Post or group not found");
      await managedGroup(scope, String(post.group_id));
      return post;
    };
    const original = await load(from);
    const target = await load(to);
    const videos = await original.getPostVideos({
      attributes: ["id"],
      joinTableAttributes: [],
      transaction,
    });
    if (!videos.length) return;
    await target.addPostVideos(
      videos.map((video) => video.id),
      { transaction },
    );
    await target.update({ cover_media_type: "video" }, { transaction });
    return linkTo(base, "post", target.id);
  });
}
if (import.meta.main) await runReport(copyPostVideosFromURL);
