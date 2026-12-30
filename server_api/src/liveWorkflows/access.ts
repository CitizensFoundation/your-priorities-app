import models from "../models/index.cjs";
import { ForbiddenError, NotFoundError } from "./services/errors.js";
import { Op } from "sequelize";

export async function groupAccess(groupId: number, userId: number) {
  if (!Number.isSafeInteger(userId) || userId < 1)
    throw new ForbiddenError("Sign in to Your Priorities first");
  const group = await models.Group.findByPk(groupId);
  if (!group || group.deleted) throw new NotFoundError("Group", groupId);
  const community = await models.Community.findByPk(group.community_id);
  const admin =
    group.user_id === userId ||
    (await group.hasGroupAdmin(userId)) ||
    Boolean(
      community &&
      (community.user_id === userId ||
        (await community.hasCommunityAdmin(userId))),
    );
  const member = admin || (await group.hasGroupUser(userId));
  if (!member)
    throw new ForbiddenError(
      "Live workflow data is restricted to group members",
    );
  return { group, userId, admin };
}

/** Match the same owner/member/community-admin access rules as groupAccess. */
export async function groupChoices(userId: number, search: string) {
  const user = await models.User.findByPk(userId, { attributes: ["id"] });
  if (!user) throw new ForbiddenError();
  const options = { attributes: ["id"] as const, joinTableAttributes: [] };
  const [members, admins, communityAdmins, ownedCommunities] =
    await Promise.all([
      user.getGroupUsers(options),
      user.getGroupAdmins(options),
      user.getCommunityAdmins(options),
      models.Community.findAll({
        where: { user_id: userId },
        attributes: ["id"],
      }),
    ]);
  const ids = (rows: { id: number }[]) => rows.map((row) => row.id);
  const groups = await models.Group.findAll({
    where: {
      [Op.or]: [
        { user_id: userId },
        { id: { [Op.in]: ids([...members, ...admins]) } },
        {
          community_id: {
            [Op.in]: ids([...communityAdmins, ...ownedCommunities]),
          },
        },
      ],
      ...(search.trim() ? { name: { [Op.iLike]: `%${search.trim()}%` } } : {}),
    },
    attributes: ["id", "name"],
    order: [["name", "ASC"]],
    limit: 50,
  });
  return groups.map((group) => ({
    id: Number(group.id),
    name: String(group.name),
  }));
}
