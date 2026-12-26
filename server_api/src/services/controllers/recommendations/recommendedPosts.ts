import type { Scope } from "../../engine/news_feeds/news_feeds_utils.js";
import { Op } from "sequelize";
import models from "../../../models/index.cjs";
export function recommendedPosts(recommendedItemIds: number[], scope: Scope) {
  return models.Post.findAll({
    where: {
      id: {
        [Op.in]: recommendedItemIds,
      },
    },
    order: [
      [{ model: models.Image, as: "PostHeaderImages" }, "updated_at", "asc"],
      [
        { model: models.Video, as: "PostVideos" },
        { model: models.Image, as: "VideoImages" },
        "updated_at",
        "asc",
      ],
    ],
    attributes: [
      "id",
      "name",
      "description",
      "public_data",
      "status",
      "content_type",
      "official_status",
      "counter_endorsements_up",
      "cover_media_type",
      "counter_endorsements_down",
      "group_id",
      "language",
      "counter_points",
      "counter_flags",
      "location",
      "created_at",
    ],
    include: [
      {
        // Category
        model: models.Category,
        required: false,
        include: [
          {
            model: models.Image,
            required: false,
            as: "CategoryIconImages",
          },
        ],
      },
      // Group
      {
        model: models.Group,
        required: true,
        attributes: models.Group.defaultAttributesPublic,
        where: {
          ...(scope.group_id && { id: scope.group_id }),
          ...(scope.community_id && { community_id: scope.community_id }),
          status: {
            [Op.in]: ["active", "featured"],
          },
        },
        include: [
          {
            model: models.Category,
            required: false,
          },
          {
            model: models.Community,
            ...(scope.domain_id && { where: { domain_id: scope.domain_id } }),
            attributes: ["id", "name", "theme_id"],
            required: !!scope.domain_id,
          },
        ],
      },
      {
        model: models.Video,
        required: false,
        attributes: ["id", "formats", "updated_at", "viewable", "public_meta"],
        as: "PostVideos",
        include: [
          {
            model: models.Image,
            as: "VideoImages",
            attributes: ["formats", "updated_at"],
            required: false,
          },
        ],
      },
      // User
      {
        model: models.User,
        required: false,
        attributes: models.User.defaultAttributesWithSocialMediaPublic,
      },
      // Image
      {
        model: models.Image,
        required: false,
        as: "PostHeaderImages",
      },
      // PointRevision
      {
        model: models.PostRevision,
        required: false,
      },
    ],
  });
}
