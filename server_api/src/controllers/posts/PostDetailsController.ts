import models from "../../models/index.cjs";
import { completed, resultOf } from "../../utils/callback.js";
import type { Video } from "../../models/instances.js";
import { type ApiHandler } from "../../httpTypes.js";
import { isValidDbId } from "../../utils/is_valid_db_id.js";
import { sendPostOrError } from "./responses.js";

export class PostDetailsController {
  static readonly get: ApiHandler = async (req, res) => {
    if (!isValidDbId(req.params.id)) return res.sendStatus(404);
    try {
      const [post, videos] = await Promise.all([
        models.Post.findOne({
          where: {
            id: req.params.id,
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
          order: [
            [
              { model: models.Image, as: "PostHeaderImages" },
              "updated_at",
              "asc",
            ],
            [
              models.Category,
              { model: models.Image, as: "CategoryIconImages" },
              "updated_at",
              "asc",
            ],
            [{ model: models.Audio, as: "PostAudios" }, "updated_at", "desc"],
            [models.Group, models.Category, "name", "asc"],
          ],
          include: [
            {
              // Category
              model: models.Category,
              attributes: { exclude: ["ip_address", "user_agent"] },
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
              attributes: [
                "id",
                "configuration",
                "name",
                "theme_id",
                "access",
                "language",
              ],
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
                    "google_analytics_code",
                    "configuration",
                    "only_admins_can_create_groups",
                  ],
                  required: true,
                  //TODO: See if this is slowing things down
                  include: [
                    {
                      model: models.Domain,
                      attributes: models.Domain.defaultAttributesPublic,
                    },
                  ],
                },
              ],
            },
            // User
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
                  through: { attributes: [] },
                },
              ],
            },
            // Image
            {
              model: models.Image,
              required: false,
              as: "PostHeaderImages",
              attributes: models.Image.defaultAttributesPublic,
            },
            {
              model: models.Audio,
              required: false,
              attributes: ["id", "formats", "updated_at", "listenable"],
              as: "PostAudios",
            },
          ],
        }),
        resultOf<Video[]>((done) =>
          models.Post.getVideosForPosts([req.params.id], done),
        ),
      ]);
      if (!post) return res.sendStatus(404);
      await completed((done) =>
        models.Post.setOrganizationUsersForPosts([post], done),
      );
      Object.assign(post.dataValues, { PostVideos: videos });
      res.send(post);
    } catch (error) {
      sendPostOrError(res, null, "view", req.user, error);
    }
  };
}
