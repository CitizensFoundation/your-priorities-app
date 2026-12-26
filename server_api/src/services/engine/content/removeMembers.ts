import type { Transaction } from "sequelize";
import models from "../../../models/index.cjs";
import type { DeletionJob } from "../../workers/jobTypes.js";
import { targetId } from "./target.js";
import { recountMemberships } from "./membershipCounters.js";
import { ContributionDeletion } from "./deleteContributions.js";

async function resolveCollection(job: DeletionJob, transaction: Transaction) {
  const options = {
    transaction,
    attributes: ["id"],
    rejectOnEmpty: true as const,
  };
  const type = job.type;
  if (type.includes("-domain-")) {
    const domain = await models.Domain.findByPk(
      targetId(job.domainId, "domainId"),
      options,
    );
    const communities = await models.Community.findAll({
      where: { domain_id: domain.id },
      attributes: ["id"],
      transaction,
    });
    const groups = await models.Group.findAll({
      where: { community_id: communities.map((row) => row.id) },
      attributes: ["id"],
      transaction,
    });
    return { domain, communities, groups };
  }
  if (type.includes("-community-")) {
    const community = await models.Community.findByPk(
      targetId(job.communityId, "communityId"),
      options,
    );
    const groups = await models.Group.findAll({
      where: { community_id: community.id },
      attributes: ["id"],
      transaction,
    });
    return { domain: null, communities: [community], groups };
  }
  if (type.includes("-group-")) {
    const group = await models.Group.findByPk(
      targetId(job.groupId, "groupId"),
      options,
    );
    return { domain: null, communities: [], groups: [group] };
  }
  throw new Error("Missing removal scope");
}

export async function removeMembers(
  job: DeletionJob,
  transaction: Transaction,
) {
  const single = job.type.startsWith("delete-");
  const ids = single ? [targetId(job.userId, "userId")] : job.userIds;
  if (!Array.isArray(ids) || !ids.length) throw new Error("Missing userIds");
  const users = [...new Set(ids.map((id) => targetId(id, "userId")))];
  if (
    !single &&
    (await models.User.count({ where: { id: users }, transaction })) !==
      users.length
  )
    throw new Error("Member not found");
  const options = { transaction };
  const { domain, communities, groups } = await resolveCollection(
    job,
    transaction,
  );
  if (job.type.endsWith("-admins")) {
    if (domain) await domain.removeDomainAdmins(users, options);
    else if (communities.length)
      await communities[0].removeCommunityAdmins(users, options);
    else await groups[0].removeGroupAdmins(users, options);
    return;
  }
  if (job.type.endsWith("-promoters")) {
    if (communities.length)
      await communities[0].removeCommunityPromoters(users, options);
    else await groups[0].removeGroupPromoters(users, options);
    return;
  }
  const content = single || job.type.endsWith("-and-delete-content");
  const groupIds = groups.map((group) => group.id);
  if (content)
    await new ContributionDeletion(transaction, users).inGroups(groupIds);
  // Single-member controllers already removed membership. Bulk operations also
  // remove child memberships only when content removal was explicitly requested.
  if (!single) {
    if (domain) await domain.removeDomainUsers(users, options);
    if (!domain || content)
      for (const community of communities)
        await community.removeCommunityUsers(users, options);
    if ((!domain && !communities.length) || content)
      for (const group of groups) await group.removeGroupUsers(users, options);
  }
  if (!job.skipRecount)
    await recountMemberships(
      groupIds,
      communities.map((c) => c.id),
      domain ? [domain.id] : [],
      transaction,
    );
}
