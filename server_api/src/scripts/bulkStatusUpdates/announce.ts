import type { BulkPost } from "../../models/documents.js";
import { adjustContent } from "../../models/collectionCounters.js";
import type { Database } from "../../models/types.js";
import { statusMessage } from "../../services/engine/posts/bulkPlan.js";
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
  const { insertActivity } =
    await import("../../services/models/ac_activity.js");
  const { saveAnnouncementDispatch, dispatchAnnouncements } =
    await import("../../services/engine/posts/bulkDispatch.js");
  const count = await db.sequelize.transaction(async (transaction) => {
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
    const selected = new Map<
      number,
      { groupId: number; status: number; entry: BulkPost }
    >();
    const groupIds = new Set<number>();
    for (const group of groups) {
      const groupId = positiveInt(String(group.id), "source group ID");
      groupIds.add(groupId);
      for (const entry of group.posts) {
        if (!entry.newOfficialStatus) continue;
        const status = integer(String(entry.newOfficialStatus), "new status");
        const postId = positiveInt(String(entry.id), "post ID");
        if (selected.has(postId))
          throw new CommandError("Duplicate post in update");
        selected.set(postId, { groupId, status, entry });
      }
    }
    const targets = await db.Group.count({
      where: { id: [...groupIds], community_id: community.id },
      transaction,
    });
    if (targets !== groupIds.size)
      throw new CommandError("Group outside update community");

    // Lock the entire selection in the bulk worker's order, across groups.
    // Keep the configured order for publishing stories after all locks are held.
    const posts = await db.Post.findAll({
      where: { id: [...selected.keys()] },
      attributes: ["id", "group_id", "official_status"],
      order: [["id", "asc"]],
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    const byId = new Map(posts.map((post) => [post.id, post]));
    const pending = [];
    for (const [postId, { entry, status, groupId }] of selected) {
      const post = byId.get(postId);
      if (!post || post.group_id !== groupId)
        throw new CommandError("Post outside configured group");
      if (
        selection.statuses &&
        !selection.extraPostIds?.includes(post.id) &&
        (post.official_status === null ||
          !selection.statuses.includes(post.official_status))
      )
        continue;
      const message = statusMessage(entry, update);
      if (!message?.content)
        throw new CommandError("Missing announcement for post " + postId);
      const data = { bulkStatusUpdateId: update.id, officialStatus: status };
      // A moderator may have blocked or removed the committed story before a retry.
      const duplicate = await db.Point.unscoped().findOne({
        where: {
          post_id: postId,
          content_type: db.Point.CONTENT_NEWS_STORY,
          "data.bulkStatusUpdateId": update.id,
          "data.officialStatus": status,
        },
        attributes: ["id"],
        transaction,
      });
      if (!duplicate)
        pending.push({
          post,
          postId,
          groupId,
          status,
          content: message.content,
          data,
          silent: message.silentMode,
        });
    }
    if (!pending.length) return 0;
    const location = await adjustContent(
      db,
      pending.map(({ groupId }) => ({ groupId, points: 1 })),
      transaction,
    );
    if (!location?.domain_id || location.community_id !== community.id)
      throw new CommandError("Group outside update community");
    for (const {
      post,
      postId,
      groupId,
      status,
      content,
      data,
      silent,
    } of pending) {
      await post.update({ official_status: status }, { transaction });
      const story = await insertPoint(
        db,
        {
          post_id: postId,
          group_id: groupId,
          ...location,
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
      const activity = await insertActivity(
        db,
        {
          type: "activity.point.newsStory.new",
          subType: "bulkOperation",
          context: silent ? { silentMode: true } : null,
          access: db.AcActivity.ACCESS_PUBLIC,
          userId,
          pointId: story.id,
          postId,
          groupId,
          communityId: community.id,
          domainId: location.domain_id,
        },
        transaction,
      );
      await saveAnnouncementDispatch(db, update.id, activity.id, transaction);
    }
    return pending.length;
  });
  // A retry may no longer match the old status. Always resume committed
  // dispatches, even when every story is already present.
  await dispatchAnnouncements(db, id);
  return count;
}
