import type { Database } from "../../models/types.js";
import { statusTemplate } from "../../services/engine/posts/bulkPlan.js";
import { completed } from "../../utils/callback.js";
import { CommandError, integer, positiveInt } from "../command.js";

interface Selection {
  groupId?: number;
  statuses?: number[];
  extraPostIds?: number[];
}

// The manual commands publish news stories. They never trigger the bulk
// mail job or move posts, and the status filter uses the current DB value.
export async function announce(
  db: Database,
  id: number,
  userId: number,
  selection: Selection = {},
) {
  const { insertPoint } = await import("../../models/pointWriting.js");
  return db.sequelize.transaction(async (transaction) => {
    const update = await db.BulkStatusUpdate.findByPk(id, {
      transaction,
      lock: true,
    });
    if (!update?.config?.groups || !update.community_id)
      throw new CommandError("Missing bulk update or community");
    const community = await db.Community.findByPk(update.community_id, {
      attributes: ["id", "domain_id"],
      transaction,
    });
    if (!community?.domain_id) throw new CommandError("Community not found");
    if (!(await db.User.findByPk(userId, { transaction, attributes: ["id"] })))
      throw new CommandError("Author not found");
    const groups = update.config.groups.filter(
      (group) => !selection.groupId || Number(group.id) === selection.groupId,
    );
    if (!groups.length) throw new CommandError("Group not found in update");
    const seen = new Set<number>();
    let written = 0;
    for (const group of groups) {
      const groupId = positiveInt(String(group.id), "source group ID");
      const target = await db.Group.findOne({
        where: { id: groupId, community_id: community.id },
        attributes: ["id"],
        transaction,
      });
      if (!target) throw new CommandError("Group outside update community");
      for (const entry of group.posts) {
        if (!entry.newOfficialStatus) continue;
        const status = integer(String(entry.newOfficialStatus), "new status");
        const postId = positiveInt(String(entry.id), "post ID");
        if (seen.has(postId))
          throw new CommandError("Duplicate post in update");
        seen.add(postId);
        const post = await db.Post.findOne({
          where: { id: postId, group_id: groupId },
          attributes: ["id", "official_status"],
          transaction,
          lock: true,
        });
        if (!post) throw new CommandError("Post outside configured group");
        if (
          selection.statuses &&
          !selection.extraPostIds?.includes(post.id) &&
          (post.official_status === null ||
            !selection.statuses.includes(post.official_status))
        )
          continue;
        const template = statusTemplate(
          entry,
          update.templates ?? update.config.templates ?? null,
        );
        const content = template?.content || entry.uniqueStatusMessage;
        if (!content)
          throw new CommandError("Missing announcement for post " + postId);
        const data = { bulkStatusUpdateId: update.id, officialStatus: status };
        const duplicate = await db.Point.findOne({
          where: {
            post_id: postId,
            content_type: db.Point.CONTENT_NEWS_STORY,
            "data.bulkStatusUpdateId": update.id,
            "data.officialStatus": status,
          },
          attributes: ["id"],
          transaction,
        });
        if (duplicate) continue;
        await post.update({ official_status: status }, { transaction });
        const story = await insertPoint(
          db,
          {
            post_id: postId,
            group_id: groupId,
            community_id: community.id,
            domain_id: community.domain_id,
            user_id: userId,
            content,
            content_type: db.Point.CONTENT_NEWS_STORY,
            status: "published",
            value: 0,
            data,
            user_agent: "performBulkUpdateScript",
            ip_address: "127.0.0.1",
          },
          transaction,
        );
        transaction.afterCommit(() =>
          completed((done) =>
            db.AcActivity.createActivity(
              {
                type: "activity.point.newsStory.new",
                subType: "bulkOperation",
                context: template?.silentMode ? { silentMode: true } : null,
                access: db.AcActivity.ACCESS_PUBLIC,
                userId,
                pointId: story.id,
                postId,
                groupId,
                communityId: community.id,
                domainId: community.domain_id,
              },
              done,
            ),
          ),
        );
        written++;
      }
    }
    return written;
  });
}
