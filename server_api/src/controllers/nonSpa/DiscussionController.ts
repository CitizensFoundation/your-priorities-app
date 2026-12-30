import type { Response } from "express";
import type { YpRequest } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import { getFullUrl } from "../../utils/sharing_parameters.js";
import { publicGroups } from "./DirectoryController.js";
import {
  firstImage,
  images,
  limit,
  pagination,
  translatedDetails,
} from "./page.js";

const groupLogo = images("GroupLogoImages");
const communityLogo = images("CommunityLogoImages");
const publicCommunity = {
  model: models.Community,
  where: { access: models.Community.ACCESS_PUBLIC },
  attributes: ["id"] as const,
  required: true,
  include: [communityLogo],
};

export class DiscussionController {
  static async group(
    id: number,
    offset: number,
    req: YpRequest,
    res: Response,
  ) {
    const group = await models.Group.findOne({
      where: { id, ...publicGroups },
      attributes: ["id", "name", "objectives", "community_id", "language"],
      order: [
        [groupLogo, "created_at", "desc"],
        [models.Community, communityLogo, "created_at", "desc"],
      ],
      include: [groupLogo, publicCommunity],
    });
    if (!group) return res.sendStatus(404);
    const posts = await models.Post.findAndCountAll({
      where: { group_id: id },
      attributes: ["id", "name"],
      limit,
      offset,
      order: [["id", "asc"]],
    });
    const image = firstImage(
      group.GroupLogoImages,
      group.Community?.CommunityLogoImages,
    );
    res.render("bot", {
      ...(await translatedDetails(req, "group", group, image)),
      ...pagination("/group/" + id, "posts", offset, posts),
      subItemsUrlbase: "/post/",
      subItemContainerName: "Posts",
      backUrl: "/community/" + group.community_id,
      backText: "Back to community",
      subItemIds: posts.rows,
    });
  }

  static async post(id: number, offset: number, req: YpRequest, res: Response) {
    const header = images("PostHeaderImages");
    const post = await models.Post.findByPk(id, {
      attributes: ["id", "name", "description", "group_id", "language"],
      order: [
        [header, "created_at", "desc"],
        [models.Group, groupLogo, "created_at", "desc"],
        [models.Group, models.Community, communityLogo, "created_at", "desc"],
      ],
      include: [
        header,
        {
          model: models.Group,
          where: publicGroups,
          required: true,
          attributes: ["id"],
          include: [groupLogo, publicCommunity],
        },
      ],
    });
    if (!post) return res.sendStatus(404);
    const points = await models.Point.findAndCountAll({
      where: { post_id: id },
      attributes: ["id", "content"],
      limit,
      offset,
      order: [["id", "asc"]],
    });
    res.render("bot", {
      url: getFullUrl(req),
      title: post.name,
      descriptionText: post.description || post.name,
      imageUrl: firstImage(
        post.PostHeaderImages,
        post.Group?.GroupLogoImages,
        post.Group?.Community?.CommunityLogoImages,
      ),
      contentType: "article",
      subItemsUrlbase: "",
      subItemIds: [],
      backUrl: "/group/" + post.group_id,
      locale: post.language,
      backText: "Back to group",
      ...pagination("/post/" + id, "points", offset, points),
      subItemContainerName: "Points",
      subItemPoints: points.rows,
    });
  }
}
