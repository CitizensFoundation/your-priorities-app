import type { AttachedVideo } from "../../models/contentVideos.js";
import models from "../../models/index.cjs";
import { Op } from "sequelize";
import _ from "lodash";
import type { Post } from "../../models/instances.js";
import { resultOf } from "../../utils/callback.js";

export async function getPostsWithAllFromIds(
  rows: Pick<Post, "id">[],
  postOrder: string,
) {
  const collectedIds = rows.map((row) => row.id);
  const [posts, videos] = await Promise.all([
    models.Post.findAll({
      where: {
        id: {
          [Op.in]: collectedIds,
        },
      },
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
        "category_id",
      ],
      order: [models.sequelize.literal(postOrder)],
      include: [
        {
          model: models.Category,
          required: false,
          include: [
            {
              model: models.Image,
              required: false,
              attributes: models.Image.defaultAttributesPublic,
              as: "CategoryIconImages",
            },
          ],
        },
        {
          model: models.Audio,
          required: false,
          attributes: ["id", "formats", "updated_at", "listenable"],
          as: "PostAudios",
        },
        {
          model: models.User,
          required: false,
          attributes: models.User.defaultAttributesWithSocialMediaPublic,
          include: [
            {
              model: models.Image,
              as: "UserProfileImages",
              attributes: ["id", "formats", "updated_at"],
              required: false,
            },
          ],
        },
        {
          model: models.Group,
          required: true,
          attributes: ["id", "configuration", "name", "theme_id", "access"],
          include: [
            {
              model: models.Category,
              required: false,
            },
            {
              model: models.Community,
              attributes: [
                "id",
                "name",
                "theme_id",
                "access",
                "google_analytics_code",
                "configuration",
                "only_admins_can_create_groups",
              ],
              required: true,
            },
          ],
        },
        {
          model: models.Image,
          attributes: models.Image.defaultAttributesPublic,
          as: "PostHeaderImages",
          required: false,
        },
      ],
    }),
    resultOf<AttachedVideo[]>((done) =>
      models.Post.getVideosForPosts(collectedIds, done),
    ),
  ]);
  for (const post of posts) {
    if (post.PostHeaderImages)
      post.PostHeaderImages = _.orderBy(
        post.PostHeaderImages,
        ["updated_at"],
        ["asc"],
      );
    if (post.Category?.CategoryIconImages)
      post.Category.CategoryIconImages = _.orderBy(
        post.Category.CategoryIconImages,
        ["updated_at"],
        ["asc"],
      );
    if (post.PostAudios)
      post.PostAudios = _.orderBy(post.PostAudios, ["updated_at"], ["desc"]);
    if (post.Group?.Categories)
      post.Group.Categories = _.orderBy(
        post.Group.Categories,
        ["name"],
        ["asc"],
      );
  }
  if (videos?.length) models.Post.addVideosToAllPosts(posts, videos);
  return posts;
}
