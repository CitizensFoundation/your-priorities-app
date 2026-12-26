import models from "../models/index.cjs";
import {
  accessColumns,
  defineRules,
  ownerId,
  communityAccess,
  communityAdmin,
  communityInclude,
  correctProvider,
  domainAdmin,
  groupAccess,
  groupAdminForCreate,
  groupForCreate,
  hasAgentKey,
  isAuthenticated,
  type Rule,
} from "./access.js";

const viewCommunity: Rule = async ({ id }, req) => {
  const community = await models.Community.findOne({
    where: { id },
    attributes: accessColumns,
  });
  if (!community) return false;
  if (community.access === models.Community.ACCESS_PUBLIC) return true;
  if (!isAuthenticated(req) || !req.user) return false;
  return community.user_id === req.user.id || communityAccess(community, req);
};

function viewGroup(participating: boolean): Rule {
  return async ({ id }, req) => {
    const group = await models.Group.findOne({
      where: { id },
      attributes: accessColumns,
      include: [communityInclude()],
    });
    if (!group) return false;
    if (participating && !(await correctProvider(req, group))) return false;
    if (
      group.access === models.Group.ACCESS_PUBLIC &&
      group.Community?.access === models.Community.ACCESS_PUBLIC
    )
      return true;
    return (
      (!!req.user && group.user_id === req.user.id) || groupAccess(group, req)
    );
  };
}

function groupAdmin(marketing: boolean): Rule {
  return async ({ id }, req) => {
    if (!isAuthenticated(req) || !req.user) return false;
    const group = await models.Group.findOne({
      where: { id },
      attributes: marketing ? accessColumns : ["id", "access", "user_id"],
    });
    if (!group) return false;
    if (
      group.user_id === req.user.id ||
      (await group.hasGroupAdmins([req.user.id]))
    )
      return true;
    return marketing && group.hasGroupPromoters([req.user.id]);
  };
}

function inDomain(creation?: "organization" | "community"): Rule {
  return async ({ id }, req) => {
    const domain = await models.Domain.findOne({
      where: { id },
      ...(!creation && { attributes: ["id", "access"] }),
    });
    if (!domain) return false;
    if (!creation && domain.access === models.Domain.ACCESS_PUBLIC) return true;
    if (!isAuthenticated(req) || !req.user) return false;
    if (
      domain.access === models.Domain.ACCESS_PUBLIC ||
      ownerId(domain) === req.user.id
    )
      return true;
    if (await domain.hasDomainUsers([req.user.id])) return true;
    return creation !== "organization" && domain.hasDomainAdmins([req.user.id]);
  };
}
function inCommunity(allowKey: boolean): Rule {
  return async ({ id }, req) => {
    const community = await models.Community.findOne({ where: { id } });
    if (!isAuthenticated(req)) return allowKey && hasAgentKey(req);
    if (!community || !req.user) return false;
    return (
      community.access === models.Community.ACCESS_PUBLIC ||
      community.user_id === req.user.id ||
      communityAccess(community, req)
    );
  };
}

export const collectionRules = defineRules({
  "user.admin": async ({ id }, req) => {
    if (!req.isAuthenticated()) return false;
    const user = await models.User.findOne({
      where: { id },
      attributes: ["id"],
    });
    return !!user && user.id === req.user.id;
  },
  "domain.admin": domainAdmin,
  "domain.viewUser": inDomain(),
  "organization.admin": async ({ id }, req) => {
    if (!isAuthenticated(req) || !req.user) return false;
    const record = await models.Organization.findOne({
      where: { id },
      attributes: ["id", "access", "user_id"],
    });
    return (
      !!record &&
      (record.user_id === req.user.id ||
        record.hasOrganizationAdmins([req.user.id]))
    );
  },
  "organization.viewUser": async ({ id }, req) => {
    const record = await models.Organization.findOne({
      where: { id },
      attributes: ["id", "access", "user_id"],
    });
    if (!record) return false;
    if (record.access === models.Organization.ACCESS_PUBLIC) return true;
    if (!isAuthenticated(req) || !req.user) return false;
    if (record.user_id === req.user.id) return true;
    // Keep the historical hasUser check. Replacing it with the differently
    // named membership association would grant new access to private records.
    return (
      "hasUser" in record &&
      typeof record.hasUser === "function" &&
      !!(await record.hasUser(req.user))
    );
  },
  "bulkStatusUpdates.admin": async (entity, req) => {
    // Rename and sendTest use only the update ID. Resolve its community before
    // authorizing so an unrelated community with the same number cannot grant access.
    if (req.params?.id && !req.params.communityId) {
      const update = await models.BulkStatusUpdate.findByPk(entity.id, {
        attributes: ["community_id"],
      });
      if (!update?.community_id) return false;
      return communityAdmin({ id: update.community_id }, req);
    }
    return communityAdmin(entity, req);
  },
  "community.marketing": async ({ id }, req) => {
    if (!isAuthenticated(req) || !req.user) return false;
    const community = await models.Community.findOne({
      where: { id },
      attributes: accessColumns,
    });
    return (
      !!community &&
      (community.user_id === req.user.id ||
        (await community.hasCommunityAdmins([req.user.id])) ||
        community.hasCommunityPromoters([req.user.id]))
    );
  },
  "group.marketing": groupAdmin(true),
  "community.admin": communityAdmin,
  "community.viewUser": viewCommunity,
  "group.admin": groupAdmin(false),
  "group.viewUser": viewGroup(false),
  "group.addTo": viewGroup(true),
  "createCommunityBulkStatusUpdate.createBulkStatusUpdate": communityAdmin,
  "createGroupCategory.createCategory": groupAdminForCreate,
  "createGroupPost.createPost": groupForCreate,
  "createGroupPoint.createPoint": groupForCreate,
  "createCommunityGroup.createGroup": inCommunity(true),
  "createDomainCommunity.createCommunity": inDomain("community"),
  "createDomainOrganization.createDomainOrganization": inDomain("organization"),
  "createCommunityOrganization.createCommunityOrganization": inCommunity(false),
});
