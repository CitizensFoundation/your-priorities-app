import _ from "lodash";
import models from "../../models/index.cjs";
import type { YpRequest } from "../../httpTypes.js";
import {
  byCommunityImages,
  byCommunitySize,
  communityImages,
  childCommunities,
  communityMember,
  type CommunityRole,
  parentFolder,
  publicCommunities,
} from "../shared/communityQueries.js";

function details() {
  return {
    attributes: models.Community.defaultAttributesPublic,
    include: [
      ...communityImages(),
      parentFolder(),
      childCommunities(),
      {
        model: models.Domain,
        required: true,
        attributes: models.Domain.defaultAttributesPublic,
      },
    ],
  };
}

function memberCommunities(
  folderId: number,
  userId: number,
  role: CommunityRole,
) {
  const { attributes, include } = details();
  const memberships = [
    ...(role === "CommunityAdmins"
      ? include
      : [...communityImages(), parentFolder()]),
    communityMember(role, userId),
  ];
  return models.Community.findAll({
    where: { in_community_folder_id: folderId },
    attributes,
    order: byCommunitySize(),
    include: memberships,
  });
}

export async function getCommunityFolder(req: YpRequest) {
  const folder = await models.Community.findByPk(req.params.communityFolderId, {
    ...details(),
    order: byCommunityImages(),
  });
  if (!folder) return null;
  const open = await models.Community.findAll({
    ...details(),
    where: { in_community_folder_id: folder.id, ...publicCommunities() },
    order: byCommunitySize(),
  });
  let communities: { id: number }[] = open;
  if (req.user) {
    const [admin, member] = await Promise.all([
      memberCommunities(folder.id, req.user.id, "CommunityAdmins"),
      memberCommunities(folder.id, req.user.id, "CommunityUsers"),
    ]);
    communities = _.uniqBy([...admin, ...member, ...open], "id");
  }
  Object.assign(folder.dataValues, { Communities: communities });
  return folder;
}
