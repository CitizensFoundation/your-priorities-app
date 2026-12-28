import type { Request } from "express";
import type db from "../models/index.cjs";

type ViewModels = Pick<typeof db, "Post" | "Group" | "Community"> & {
  Group: { ACCESS_PUBLIC: number };
};

type GroupAccess = (
  group: YpGroupData, req: Request, done: (error: unknown, allowed: boolean) => void
) => void;

// Use the same post and group snapshot for the view policy and the destination.
// A caller who cannot view the post gets no information about its group.
export function createVisiblePostGroupLookup(models: ViewModels, checkGroupAccess: GroupAccess) {
  return async function visiblePostGroup(req: Request, id: number): Promise<number | undefined> {
    const post = await models.Post.findOne({
      where: { id },
      attributes: ["id", "user_id"],
      include: [{
        model: models.Group,
        required: true,
        attributes: ["id", "access", "user_id", "configuration"],
        include: [{
          model: models.Community,
          required: true,
          attributes: ["id", "access", "user_id", "configuration"],
        }],
      }],
    });
    if (!post?.Group) return;
    const group = post.Group;
    const user = req.user as { id: number } | undefined;
    if (group.access === models.Group.ACCESS_PUBLIC || (user && post.user_id === user.id)) return group.id;
    const visible = await new Promise<boolean>((resolve, reject) => {
      checkGroupAccess(group, req, (error, allowed) => error ? reject(error) : resolve(allowed));
    });
    return visible ? group.id : undefined;
  };
}
