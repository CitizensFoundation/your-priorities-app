import { Op } from "sequelize";
import type { Group } from "../../models/instances.js";
import type { Order } from "../../models/queries.js";
import _ from "lodash";
import models from "../../models/index.cjs";
import type { YpRequest } from "../../httpTypes.js";
import type { DirectoryGroup } from "../shared/groupQueries.js";
import { completed } from "../../utils/callback.js";

const options = () => ({
  attributes: models.Group.defaultAttributesPublic,
  order: [
    ["counter_users", "desc"],
    [
      { model: models.Image, as: "GroupLogoImages" as const },
      "created_at",
      "asc",
    ],
    [
      { model: models.Image, as: "GroupHeaderImages" as const },
      "created_at",
      "asc",
    ],
    [models.Category, "name", "asc"],
  ] as const satisfies Order<Group>,
  include: models.Group.masterGroupIncludes(models),
});

async function publicGroups(
  req: YpRequest,
  folderId: number,
): Promise<DirectoryGroup[]> {
  const key =
    "cache:groups_folder:" + folderId + ":" + models.Group.ACCESS_SECRET;
  const cached = await req.redisClient.get(key);
  if (cached) return JSON.parse(cached);
  const groups = await models.Group.findAll({
    ...options(),
    where: {
      in_group_folder_id: folderId,
      access: { [Op.ne]: models.Group.ACCESS_SECRET },
      status: { [Op.ne]: "hidden" },
    },
  });
  await req.redisClient.setEx(
    key,
    parseInt(process.env.GROUPS_CACHE_TTL || "3"),
    JSON.stringify(groups),
  );
  return groups;
}

function memberGroups(
  folderId: number,
  userId: number,
  as: "GroupUsers" | "GroupAdmins",
) {
  return models.Group.findAll({
    ...options(),
    where: { in_group_folder_id: folderId },
    include: [
      {
        model: models.User,
        as,
        attributes: ["id"],
        required: true,
        ...(as === "GroupAdmins" && { through: { attributes: [] } }),
        where: { id: userId },
      },
      ...models.Group.masterGroupIncludes(models),
    ],
  });
}

export async function getGroupFolder(req: YpRequest) {
  const folder = await models.Group.findOne({
    ...options(),
    where: { id: req.params.groupFolderId, is_group_folder: true },
  });
  if (!folder) return null;
  await completed((done) =>
    models.Group.addVideosAndCommunityLinksToGroups([folder], done),
  );
  let groups = await publicGroups(req, folder.id);
  // Only the public query can be shared between users.
  if (req.user) {
    const [admin, member] = await Promise.all([
      memberGroups(folder.id, req.user.id, "GroupAdmins"),
      memberGroups(folder.id, req.user.id, "GroupUsers"),
    ]);
    groups = _.uniqBy([...admin, ...member, ...groups], "id");
  }
  await completed((done) =>
    models.Group.addVideosAndCommunityLinksToGroups(groups, done),
  );
  Object.assign(folder.dataValues, { Groups: groups });
  return folder;
}
