import models from "../../../models/index.cjs";
import type { AnonymizationJob, DeletionJob } from "../../workers/jobTypes.js";

export type ContentJob = AnonymizationJob | DeletionJob;
export type Scope = "Post" | "Group" | "Community";
export function targetId(value: number | string | undefined, name: string) {
  if (typeof value === "string" && !/^\d+$/.test(value))
    throw new Error("Invalid " + name);
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid " + name);
  return id;
}

export async function targetContext(job: ContentJob, scope: Scope) {
  const postId = scope === "Post" ? targetId(job.postId, "postId") : undefined;
  const post = postId
    ? await models.Post.unscoped().findByPk(postId, {
        attributes: ["id", "name", "group_id"],
        rejectOnEmpty: true,
      })
    : undefined;
  const groupId =
    scope === "Community"
      ? undefined
      : (post?.group_id ?? targetId(job.groupId, "groupId"));
  const group = groupId
    ? await models.Group.unscoped().findByPk(groupId, {
        attributes: ["id", "name", "community_id"],
        rejectOnEmpty: true,
      })
    : undefined;
  const communityId =
    group?.community_id ?? targetId(job.communityId, "communityId");
  const community = await models.Community.unscoped().findByPk(communityId, {
    attributes: ["id", "name", "domain_id"],
    rejectOnEmpty: true,
  });
  const name =
    scope === "Post"
      ? (job.postName ?? post?.name)
      : scope === "Group"
        ? (job.groupName ?? group?.name)
        : (job.communityName ?? community.name);
  return {
    name,
    location: { postId, groupId, communityId, domainId: community.domain_id },
  };
}
