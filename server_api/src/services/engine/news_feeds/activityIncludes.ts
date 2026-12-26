import { Op, type IncludeOptions } from "sequelize";
import models from "../../../models/index.cjs";
import type { FeedOptions } from "./news_feeds_utils.js";

export function activitiesDefaultIncludes(
  options: FeedOptions,
): IncludeOptions[] {
  const community: IncludeOptions = {
    model: models.Community,
    attributes: models.Community.defaultAttributesPublic,
    required: !!options.domain_id,
    ...(options.domain_id && {
      where: { access: models.Community.ACCESS_PUBLIC },
    }),
  };
  const publicGroups = !!(options.domain_id || options.community_id);
  const group: IncludeOptions = {
    model: models.Group,
    attributes: models.Group.defaultAttributesPublic,
    required: publicGroups,
    ...(publicGroups && {
      where: {
        access: {
          [Op.in]: [
            models.Group.ACCESS_PUBLIC,
            models.Group.ACCESS_OPEN_TO_COMMUNITY,
          ],
        },
      },
    }),
    include: [
      {
        model: models.Image,
        as: "GroupLogoImages",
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
          as: "UserProfileImages",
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
          attributes: ["id", "configuration", "theme_id", "access"],
        },
        {
          model: models.User,
          attributes: ["id"],
          required: false,
        },
        {
          model: models.Image,
          as: "PostHeaderImages",
          attributes: models.Image.defaultAttributesPublic,
          required: false,
        },
        {
          model: models.Audio,
          required: false,
          attributes: ["id", "formats", "updated_at", "listenable"],
          as: "PostAudios",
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
              as: "CategoryIconImages",
            },
          ],
        },
      ],
    },
    {
      model: models.Point,
      required: false,
      attributes: [...models.Point.defaultAttributesPublic, ...["user_id"]],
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
          attributes: ["id", "formats", "updated_at", "listenable"],
          as: "PointAudios",
        },
        {
          model: models.Post,
          attributes: ["id", "group_id"],
          required: false,
        },
        {
          model: models.User,
          attributes: ["id"],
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
