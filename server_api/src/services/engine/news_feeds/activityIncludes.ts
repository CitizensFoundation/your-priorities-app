import { Op, type WhereOptions } from "sequelize";
import type { Attributes } from "../../../models/attributes.js";
import models from "../../../models/index.cjs";
import type { FeedOptions } from "./news_feeds_utils.js";

// Apply the same visibility joins when selecting IDs and loading content.
// Optional media joins could count multiple rows for the same activity.
export function activityVisibilityIncludes(options: FeedOptions) {
  return activitiesDefaultIncludes(options)
    .filter((entry) => entry.required)
    .map((entry) => ({
      model: entry.model,
      ...("where" in entry && { where: entry.where }),
      attributes: [],
      required: true,
    }));
}

export function activitiesDefaultIncludes(options: FeedOptions) {
  const community = {
    model: models.Community,
    attributes: models.Community.defaultAttributesPublic,
    required: !!options.domain_id,
    ...(options.domain_id && {
      where: { access: models.Community.ACCESS_PUBLIC },
    }),
  };
  const publicGroups = !!(options.domain_id || options.community_id);
  const groupWhere: WhereOptions<Attributes["Group"]> = {
    access: {
      [Op.in]: [
        models.Group.ACCESS_PUBLIC,
        models.Group.ACCESS_OPEN_TO_COMMUNITY,
      ],
    },
  };
  const group = {
    model: models.Group,
    attributes: models.Group.defaultAttributesPublic,
    required: publicGroups,
    ...(publicGroups && { where: groupWhere }),
    include: [
      {
        model: models.Image,
        as: "GroupLogoImages" as const,
        attributes: models.Image.defaultAttributesPublic,
        required: false,
      },
    ],
  };
  return [
    {
      model: models.User,
      required: true,
      attributes: models.User.defaultAttributesWithSocialMediaPublic,
      include: [
        {
          model: models.Image,
          as: "UserProfileImages" as const,
          attributes: models.Image.defaultAttributesPublic,
          required: false,
        },
      ],
    },
    {
      model: models.Domain,
      required: true,
      attributes: models.Domain.defaultAttributesPublic,
    },
    community,
    group,
    {
      model: models.Post,
      required: false,
      attributes: models.Post.defaultAttributesPublic,
      include: [
        {
          model: models.Group,
          required: false,
          attributes: ["id", "configuration", "theme_id", "access"] as const,
        },
        {
          model: models.User,
          attributes: ["id"] as const,
          required: false,
        },
        {
          model: models.Image,
          as: "PostHeaderImages" as const,
          attributes: models.Image.defaultAttributesPublic,
          required: false,
        },
        {
          model: models.Audio,
          required: false,
          attributes: ["id", "formats", "updated_at", "listenable"] as const,
          as: "PostAudios" as const,
        },
        {
          // Category
          model: models.Category,
          required: false,
          include: [
            {
              model: models.Image,
              attributes: models.Image.defaultAttributesPublic,
              required: false,
              as: "CategoryIconImages" as const,
            },
          ],
        },
      ],
    },
    {
      model: models.Point,
      required: false,
      attributes: [...models.Point.defaultAttributesPublic, "user_id"] as const,
      include: [
        {
          model: models.PointRevision,
          attributes: models.PointRevision.defaultAttributesPublic,
          include: [
            {
              model: models.User,
              attributes: models.User.defaultAttributesWithSocialMediaPublic,
              required: false,
            },
          ],
          required: false,
        },
        {
          model: models.Audio,
          required: false,
          attributes: ["id", "formats", "updated_at", "listenable"] as const,
          as: "PointAudios" as const,
        },
        {
          model: models.Post,
          attributes: ["id", "group_id"] as const,
          required: false,
        },
        {
          model: models.User,
          attributes: ["id"] as const,
          required: false,
        },
      ],
    },
    {
      model: models.PostStatusChange,
      attributes: models.PostStatusChange.defaultAttributesPublic,
      required: false,
    },
  ];
}
