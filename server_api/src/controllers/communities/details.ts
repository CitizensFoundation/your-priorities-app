import { Op } from "sequelize";
import _ from "lodash";
import models from "../../models/index.cjs";
import type { DirectoryGroup } from "../shared/groupQueries.js";
import type { YpRequest } from "../../httpTypes.js";
import { completed } from "../../utils/callback.js";
import {
  byCommunityImages,
  communityImages,
  parentFolder,
} from "../shared/communityQueries.js";

function groupOrder(withLogo = true) {
  const users = ["counter_users", "desc"] as const;
  const logo = [
    { model: models.Image, as: "GroupLogoImages" },
    "created_at",
    "asc",
  ] as const;
  return withLogo ? [users, logo] : [users];
}

async function visibleGroups(
  req: YpRequest,
  communityId: number,
): Promise<DirectoryGroup[]> {
  const key =
    "cache:community_groups:" + communityId + ":" + (req.user?.id ?? 0);
  const cached = await req.redisClient.get(key);
  if (cached) return JSON.parse(cached);
  const groups = await models.Group.findAll({
    where: {
      community_id: communityId,
      in_group_folder_id: null,
      access: { [Op.ne]: models.Group.ACCESS_SECRET },
      status: { [Op.ne]: "hidden" },
    },
    attributes: models.Group.defaultAttributesPublic,
    order: groupOrder(),
    include: models.Group.masterGroupIncludes(models),
  });
  await req.redisClient.setEx(
    key,
    parseInt(process.env.GROUPS_CACHE_TTL || "3"),
    JSON.stringify(groups),
  );
  return groups;
}

function memberGroups(
  communityId: number,
  userId: number,
  as: "GroupAdmins" | "GroupUsers",
) {
  return models.Group.findAll({
    where: { community_id: communityId, in_group_folder_id: null },
    attributes: models.Group.defaultAttributesPublic,
    order: groupOrder(as === "GroupAdmins"),
    include: [
      {
        model: models.User,
        as,
        attributes: ["id"],
        required: true,
        through: { attributes: [] },
        where: { id: userId },
      },
      ...models.Group.masterGroupIncludes(models),
    ],
  });
}

function sortGroup(group: DirectoryGroup) {
  const fields = group.dataValues ?? group;
  if (group.GroupLogoImages)
    Object.assign(fields, {
      GroupLogoImages: _.orderBy(
        group.GroupLogoImages,
        ["created_at"],
        ["asc"],
      ),
    });
  if (group.GroupHeaderImages)
    Object.assign(fields, {
      GroupHeaderImages: _.orderBy(
        group.GroupHeaderImages,
        ["created_at"],
        ["asc"],
      ),
    });
  if (group.Categories)
    Object.assign(fields, {
      Categories: _.orderBy(group.Categories, ["name"], ["asc"]),
    });
}

export async function getCommunity(req: YpRequest) {
  const community = await models.Community.findByPk(req.params.id, {
    attributes: models.Community.defaultAttributesPublic,
    order: byCommunityImages(),
    include: [
      {
        model: models.Domain,
        attributes: models.Domain.defaultAttributesPublic,
      },
      ...communityImages(),
      parentFolder(),
    ],
  });
  if (!community) return null;
  await completed((done) =>
    models.Community.addVideosToCommunity(community, done),
  );
  let groups = await visibleGroups(req, community.id);
  if (req.user) {
    const [admin, member] = await Promise.all([
      memberGroups(community.id, req.user.id, "GroupAdmins"),
      memberGroups(community.id, req.user.id, "GroupUsers"),
    ]);
    groups = _.uniqBy([...admin, ...member, ...groups], "id");
    groups.forEach(sortGroup);
  }
  await completed((done) =>
    models.Group.addVideosAndCommunityLinksToGroups(groups, done),
  );
  Object.assign(community.dataValues, { Groups: groups });
  return community;
}
