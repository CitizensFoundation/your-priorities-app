import { Op } from "sequelize";
import models from "../../../models/index.cjs";
import type { ActivityOptions } from "../../models/activityTypes.js";
import { completed } from "../../../utils/callback.js";
import type { AnonymizationJob } from "../../workers/jobTypes.js";
import {
  type ContentJob,
  type Scope,
  directCommunityContent,
  targetContext,
} from "./target.js";

function notice(options: Omit<ActivityOptions, "type">) {
  return completed((done) =>
    models.AcActivity.createActivity(
      { ...options, type: "activity.system.generalUserNotification" },
      done,
    ),
  );
}

export async function completionNotice(
  job: ContentJob,
  scope: Scope,
  action: "anonymize" | "delete",
  failed: boolean,
) {
  if (!job.userId) return;
  const { name, location } = await targetContext(job, scope);
  return notice({
    ...location,
    userId: job.userId,
    object: {
      type: action + scope + "Content" + (failed ? "Error" : "Done"),
      name,
      forwardToUser: true,
      ...(action === "delete" ? { offerReload: true } : {}),
    },
  });
}

export async function notifyAuthors(
  job: AnonymizationJob,
  scope: "Group" | "Community",
) {
  const { name, location } = await targetContext(job, scope);
  const groups = location.groupId
    ? [location.groupId]
    : (
        await models.Group.findAll({
          where: { community_id: location.communityId },
          attributes: ["id"],
        })
      ).map((group) => group.id);
  const inGroup = { group_id: { [Op.in]: groups } };
  const posts = await models.Post.findAll({
    where: inGroup,
    attributes: ["id", "user_id"],
  });
  const attached = { post_id: { [Op.in]: posts.map((post) => post.id) } };
  const points = await models.Point.findAll({
    where: {
      [Op.or]:
        scope === "Group"
          ? [inGroup, attached]
          : [
              inGroup,
              attached,
              await directCommunityContent(location.communityId),
            ],
    },
    attributes: ["id", "user_id"],
  });
  const users = new Map<number, { postIds: number[]; pointIds: number[] }>();
  function collect(
    items: { user_id: number | null; id: number }[],
    field: "postIds" | "pointIds",
  ) {
    for (const { user_id, id } of items) {
      if (user_id == null) continue;
      const list = users.get(user_id) ?? { postIds: [], pointIds: [] };
      list[field].push(id);
      users.set(user_id, list);
    }
  }
  collect(posts, "postIds");
  collect(points, "pointIds");
  for (const [userId, ids] of users)
    await notice({
      ...location,
      userId,
      object: {
        type:
          scope === "Group"
            ? "groupContentToBeAnonymized"
            : "communityContentToBeAnonymized",
        name,
        forwardToUser: true,
        sendEmail: true,
        ...ids,
      },
    });
}
