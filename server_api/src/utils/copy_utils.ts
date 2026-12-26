import type { DbId, Done } from "../models/methods.js";
import type { Group, Post } from "../models/instances.js";
import models from "../models/index.cjs";
import { duplicateCommunity } from "./copy/communities.js";
import {
  type CommunityCopy,
  type CopyContext,
  type CopyOptions,
  type LinkFrom,
  withCallback,
} from "./copy/context.js";
import { duplicateGroup } from "./copy/groups.js";
import { duplicatePost } from "./copy/posts.js";
export { clonePagesForCommunity, clonePagesForGroup } from "./copy/pages.js";
export type { CopyOptions, CommunityCopy } from "./copy/context.js";

function inDomain<T>(
  domainId: DbId,
  options: CopyOptions,
  operation: (ctx: CopyContext) => Promise<T>,
) {
  return models.sequelize.transaction(async (transaction) => {
    const domain = await models.Domain.findByPk(domainId, {
      attributes: ["id"],
      transaction,
    });
    if (!domain) throw new Error("Target domain not found");
    return operation({
      domainId: domain.id,
      options,
      transaction,
      communities: new Map(),
    });
  });
}

export function copyPost(
  id: DbId,
  groupId: DbId,
  options: CopyOptions = {},
  done?: Done<Post>,
) {
  return withCallback(
    models.sequelize.transaction(async (transaction) => {
      const group = await models.Group.findByPk(groupId, {
        attributes: ["id"],
        transaction,
        include: [
          {
            model: models.Community,
            attributes: ["id"],
            required: true,
            include: [
              { model: models.Domain, attributes: ["id"], required: true },
            ],
          },
        ],
      });
      if (!group?.Community?.Domain) throw new Error("Target group not found");
      const domainId = group.Community.Domain.id;
      return duplicatePost(
        { transaction, options, domainId, communities: new Map() },
        id,
        {
          group_id: group.id,
          community_id: group.Community.id,
          domain_id: domainId,
        },
      );
    }),
    done,
  );
}

export function copyGroup(
  id: DbId,
  to: { id: DbId },
  domainId: DbId,
  options: CopyOptions = {},
  done?: Done<Group>,
) {
  return withCallback(
    inDomain(domainId, options, async (ctx) => {
      const { transaction } = ctx;
      const community = await models.Community.findOne({
        where: { id: to.id, domain_id: ctx.domainId },
        attributes: ["id", "name"],
        transaction,
      });
      if (!community) throw new Error("Community outside target domain");
      let folderId: number | undefined;
      if (options.setInGroupFolderId !== undefined) {
        const folder = await models.Group.findOne({
          where: {
            id: options.setInGroupFolderId,
            community_id: community.id,
            is_group_folder: true,
          },
          attributes: ["id"],
          transaction,
        });
        if (!folder) throw new Error("Folder outside target community");
        folderId = folder.id;
      }
      return duplicateGroup(
        ctx,
        id,
        community,
        (linked, parent) => duplicateCommunity(ctx, linked, parent),
        undefined,
        folderId,
      );
    }),
    done,
  );
}

type OnCopy = Done<CommunityCopy>;
export function copyCommunity(
  id: DbId,
  domainId: DbId,
  options: CopyOptions = {},
  from?: LinkFrom | null,
  done?: OnCopy,
) {
  return withCallback(
    inDomain(domainId, options, (ctx) => duplicateCommunity(ctx, id, from)),
    done,
  );
}

export const structure: Readonly<CopyOptions> = {
  copyGroups: true,
  skipUsers: true,
  skipEndorsementQualitiesAndRatings: true,
  resetEndorsementCounters: true,
  skipActivities: true,
  recountGroupPosts: true,
};

export function copyCommunityOnlyGroups(id: DbId, domain: DbId, done?: OnCopy) {
  return copyCommunity(id, domain, structure, null, done);
}
export function copyCommunityWithEverything(
  id: DbId,
  domain: DbId,
  options: CopyOptions = {},
  done?: OnCopy,
) {
  return copyCommunity(
    id,
    domain,
    { ...options, copyGroups: true, copyPosts: true, copyPoints: true },
    null,
    done,
  );
}
export function deepCopyCommunityOnlyStructureWithAdminsAndPosts(
  id: DbId,
  domain: DbId,
  done?: OnCopy,
) {
  return copyCommunity(
    id,
    domain,
    { ...structure, deepCopyLinks: true, copyPosts: true },
    null,
    done,
  );
}
export function copyCommunityNoUsersNoEndorsementsNoPoints(
  id: DbId,
  domain: DbId,
  done?: OnCopy,
) {
  return copyCommunity(
    id,
    domain,
    { ...structure, copyPosts: true },
    null,
    done,
  );
}
export function copyCommunityNoUsersNoEndorsements(
  id: DbId,
  domain: DbId,
  done?: OnCopy,
) {
  return copyCommunity(
    id,
    domain,
    { ...structure, copyPosts: true, copyPoints: true },
    null,
    done,
  );
}
export function copyCommunityNoUsersNoEndorsementsOneGroup(
  id: DbId,
  group: DbId,
  domain: DbId,
  done?: OnCopy,
) {
  return copyCommunity(
    id,
    domain,
    { ...structure, copyOneGroupId: group, copyPosts: true, copyPoints: true },
    null,
    done,
  );
}
