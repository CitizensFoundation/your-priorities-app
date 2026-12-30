import type { Request } from "express";
import models from "../models/index.cjs";
import { createVisiblePostGroupLookup } from "../utils/visiblePostGroup.js";
import {
  type AccessGroup,
  accessColumns,
  defineRules,
  ownerId,
  communityInclude,
  correctProvider,
  groupAccess,
  hasAgentKey,
  isAuthenticated,
  type Rule,
} from "./access.js";

function groupInclude(
  withCommunity: boolean,
  required = false,
  requireCommunity = false,
) {
  return {
    model: models.Group,
    attributes: accessColumns,
    required,
    ...(withCommunity && { include: [communityInclude(requireCommunity)] }),
  };
}

async function canView(group: AccessGroup, owner: number | null, req: Request) {
  if (
    group.access === models.Group.ACCESS_PUBLIC ||
    (req.user && owner === req.user.id)
  )
    return true;
  return !!group.Community && groupAccess(group, req);
}

export const visiblePostGroup = createVisiblePostGroupLookup(
  models,
  groupAccess,
);

function postAction(action: "vote" | "admin" | "status"): Rule {
  return async ({ id }, req) => {
    if (action === "status" && !isAuthenticated(req)) return false;
    const post = await models.Post.findOne({
      where: { id },
      attributes: ["id", "user_id"],
      include: [groupInclude(action === "vote", false, true)],
    });
    if (!post) return false;
    const group = post.Group;
    if (action === "status")
      return !!group && !!req.user && group.hasGroupAdmins([req.user.id]);
    if (action === "admin") {
      if (!isAuthenticated(req, group) || !req.user) return false;
      return (
        post.user_id === req.user.id ||
        (!!group && group.hasGroupAdmins([req.user.id]))
      );
    }
    if (!group) return false;
    const allowed =
      hasAgentKey(req) ||
      ((await correctProvider(req, group)) &&
        (await canView(group, post.user_id, req)));
    if (allowed) req.authorizedVoteGroupId = group.id;
    return allowed;
  };
}

function pointAction(action: "view" | "vote" | "add" | "admin"): Rule {
  return async ({ id }, req) => {
    const point = await models.Point.findOne({
      where: { id },
      attributes: ["id", "user_id"],
      include: [
        {
          model: models.Post,
          attributes: ["id", "user_id"],
          include: [groupInclude(action !== "admin")],
          required: false,
        },
        groupInclude(action === "view"),
      ],
    });
    if (!point) return false;
    const group = point.Post ? point.Post.Group : point.Group;
    if (!group) return false;
    if (action === "admin") {
      if (!isAuthenticated(req, group) || !req.user) return false;
      return (
        point.user_id === req.user.id || group.hasGroupAdmins([req.user.id])
      );
    }
    if (action !== "view" && !(await correctProvider(req, group))) return false;
    return canView(group, point.user_id, req);
  };
}

export const contentRules = defineRules({
  "post.admin": postAction("admin"),
  "post.statusChange": postAction("status"),
  "post.viewUser": async ({ id }, req) =>
    (await visiblePostGroup(req, id)) != null,
  "post.vote": postAction("vote"),
  "point.admin": pointAction("admin"),
  "point.viewUser": pointAction("view"),
  "point.addTo": pointAction("add"),
  "point.vote": pointAction("vote"),
  "image.viewUser": async ({ id }, req) => {
    const image = await models.Image.findOne({
      where: { id },
      attributes: ["id", "user_id"],
      include: [
        {
          model: models.Post,
          as: "PostUserImages",
          attributes: ["id"],
          include: [groupInclude(true)],
        },
      ],
    });
    const group = image?.PostUserImages?.[0]?.Group;
    return !!group && canView(group, group.user_id, req);
  },
  "category.admin": async ({ id }, req) => {
    if (!isAuthenticated(req) || !req.user) return false;
    const category = await models.Category.findOne({
      where: { id },
      include: [models.Group],
    });
    return (
      !!category &&
      (ownerId(category) === req.user.id ||
        (!!category.Group && category.Group.hasGroupAdmins([req.user.id])))
    );
  },
  "category.viewUser": async ({ id }, req) => {
    const category = await models.Category.findOne({
      where: { id },
      include: [groupInclude(true)],
    });
    return !!category?.Group && canView(category.Group, ownerId(category), req);
  },
});
