import type { Database } from "../../models/types.js";
import { completed } from "../../utils/callback.js";
import type { Issue } from "./feed.js";
import { CommandError } from "../command.js";

export async function saveIssue(
  db: Database,
  issue: Issue,
  domainId: number,
  userId: number,
  notify: boolean,
) {
  const { groupId, sessionId, issueId, issueStatus, name, description } = issue;
  const official_status = issueStatus.includes("Samþykkt")
    ? 2
    : issueStatus.includes("Fellt")
      ? -2
      : -1;

  // Keep remote requests outside the transaction. Serializing by destination
  // domain prevents concurrent imports from creating duplicate posts.
  return db.sequelize.transaction(async (transaction) => {
    const domain = await db.Domain.findByPk(domainId, {
      attributes: ["id"],
      transaction,
      lock: true,
    });
    if (!domain) throw new CommandError("Domain not found");
    const scope = {
      model: db.Community,
      where: { domain_id: domainId },
      attributes: ["id"] as const,
      required: true,
    };
    const group = await db.Group.findByPk(groupId, {
      attributes: ["id", "configuration", "in_group_folder_id"],
      include: [scope],
      transaction,
      lock: true,
    });
    if (!group?.Community)
      throw new CommandError("Issue group outside selected domain");
    const existing = await db.Post.findOne({
      where: {
        "public_data.law_issue.sessionId": sessionId,
        "public_data.law_issue.issueId": issueId,
      },
      include: [
        {
          model: db.Group,
          required: true,
          attributes: [],
          include: [{ ...scope, attributes: [] }],
        },
      ],
      transaction,
      lock: true,
    });
    if (existing) {
      const previous = existing.public_data?.law_issue;
      if (!previous || previous.issueStatus === issueStatus) return "unchanged";
      await existing.update(
        {
          official_status,
          public_data: {
            ...existing.public_data,
            law_issue: { ...previous, issueStatus },
          },
        },
        { transaction },
      );
      return "updated";
    }
    const imageId = group.configuration?.defaultDataImageId;
    const image = imageId
      ? await db.Image.findByPk(imageId, { attributes: ["id"], transaction })
      : null;
    const post = await db.Post.create(
      {
        name,
        description,
        group_id: groupId,
        user_id: userId,
        cover_media_type: image ? "image" : "none",
        official_status,
        status: "published",
        counter_endorsements_up: 0,
        content_type: db.Post.CONTENT_IDEA,
        public_data: { law_issue: issue },
        user_agent: "Betra Ísland - Kæra Alþingi - Íbúar ses",
        ip_address: "127.0.0.1",
      },
      { transaction },
    );
    await db.PostRevision.create(
      { post_id: post.id, user_id: userId, name, description },
      { transaction },
    );
    if (image) await post.addPostHeaderImage(image.id, { transaction });
    const communityId = group.Community.id;
    await group.increment("counter_posts", { transaction });
    await group.Community.increment("counter_posts", { transaction });
    await domain.increment("counter_posts", { transaction });
    if (group.in_group_folder_id)
      transaction.afterCommit(async () => {
        const { default: queue } =
          await import("../../services/workers/queue.cjs");
        queue.add(
          "delayed-job",
          { type: "recount-group-folder", groupId },
          "low",
        );
      });
    if (notify)
      transaction.afterCommit(() =>
        completed((done) =>
          db.AcActivity.createActivity(
            {
              type: "activity.post.new",
              userId,
              domainId,
              communityId,
              groupId,
              postId: post.id,
              access: db.AcActivity.ACCESS_PUBLIC,
            },
            done,
          ),
        ),
      );
    return "created";
  });
}
