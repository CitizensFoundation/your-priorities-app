import type { Request } from "express";
import type db from "../models/index.cjs";
import type { AccessGroup } from "../authorization/access.js";
import type { DbId } from "../models/methods.js";

type ViewModels = Pick<typeof db, "Post" | "Group" | "Community"> & {
  Group: { ACCESS_PUBLIC: number };
};

type GroupAccess = (
  group: AccessGroup & { id: number },
  req: Request,
) => Promise<boolean>;

// Use the same post and group snapshot for the view policy and the destination.
// A caller who cannot view the post gets no information about its group.
export function createVisiblePostGroupLookup(
  models: ViewModels,
  checkGroupAccess: GroupAccess,
) {
  return async function visiblePostGroup(
    req: Request,
    id: DbId,
  ): Promise<number | undefined> {
    const post = await models.Post.findOne({
      where: { id },
      attributes: ["id", "user_id"],
      include: [
        {
          model: models.Group,
          required: true,
          attributes: ["id", "access", "user_id", "configuration"],
          include: [
            {
              model: models.Community,
              required: true,
              attributes: ["id", "access", "user_id", "configuration"],
            },
          ],
        },
      ],
    });
    if (!post?.Group) return;
    const group = post.Group;
    if (
      group.access === models.Group.ACCESS_PUBLIC ||
      (req.user && post.user_id === req.user.id)
    )
      return group.id;
    return (await checkGroupAccess(group, req)) ? group.id : undefined;
  };
}
