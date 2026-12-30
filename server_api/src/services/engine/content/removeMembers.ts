import type { Transaction } from "sequelize";
import models from "../../../models/index.cjs";
import {
  ContentChanged,
  selectCommunityGroups,
} from "../../../utils/contentSelection.js";
import type { DeletionJob } from "../../workers/jobTypes.js";
import { targetId } from "./target.js";
import { recountMemberships } from "./membershipCounters.js";
import { ContributionDeletion } from "./deleteContributions.js";

async function resolveCollection(job: DeletionJob, transaction: Transaction) {
  const options = {
    transaction,
    attributes: ["id"] as const,
    rejectOnEmpty: true as const,
  };
  const type = job.type;
  if (type.includes("-group-")) {
    const group = await models.Group.findByPk(
      targetId(job.groupId, "groupId"),
      options,
    );
    async function lock() {
      await models.Group.findByPk(group.id, {
        ...options,
        lock: transaction.LOCK.NO_KEY_UPDATE,
      });
    }
    return { domain: null, communities: [], groups: [group], lock };
  }
  const domain = type.includes("-domain-")
    ? await models.Domain.findByPk(targetId(job.domainId, "domainId"), options)
    : null;
  if (!domain && !type.includes("-community-"))
    throw new Error("Missing removal scope");
  const where = domain
    ? { domain_id: domain.id }
    : { id: targetId(job.communityId, "communityId") };
  const readCommunities = () =>
    models.Community.findAll({
      where,
      attributes: ["id"],
      order: [["id", "asc"]],
      transaction,
    });
  const communities = await readCommunities();
  if (!domain && !communities.length) throw new Error("Community not found");
  // Select the entire domain at once. Locking one community at a time
  // could take a parent lock before another worker's lower-ID group.
  const selected = await selectCommunityGroups(
    models,
    communities.map((row) => row.id),
    transaction,
  );
  async function lock() {
    await selected.lock();
    if (domain)
      await models.Domain.findByPk(domain.id, {
        ...options,
        lock: transaction.LOCK.NO_KEY_UPDATE,
      });
    const current = await readCommunities();
    if (
      current.length !== communities.length ||
      current.some((row, i) => row.id !== communities[i].id)
    )
      throw new ContentChanged();
  }
  return { domain, communities, groups: selected.groups, lock };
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
  const { domain, communities, groups, lock } = await resolveCollection(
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
    await new ContributionDeletion(transaction, users).inGroups(groupIds, lock);
  else await lock();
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
