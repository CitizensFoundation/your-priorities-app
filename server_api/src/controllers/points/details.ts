import type { AttachedVideo } from "../../models/contentVideos.js";
import models from "../../models/index.cjs";
import type { DbId } from "../../models/methods.js";
import { completed, resultOf } from "../../utils/callback.js";
export async function loadPointWithAll(pointId: DbId) {
  const point = await models.Point.findOne({
    where: {
      id: pointId,
    },
    attributes: [
      "id",
      "name",
      "content",
      "status",
      "value",
      "counter_quality_up",
      "counter_quality_down",
      "counter_flags",
      "embed_data",
      "data",
      "public_data",
      "language",
      "group_id",
      "post_id",
      "user_id",
    ],
    order: [
      [models.PointRevision, "created_at", "asc"],
      [
        models.User,
        { model: models.Image, as: "UserProfileImages" },
        "created_at",
        "asc",
      ],
      [{ model: models.Audio, as: "PointAudios" }, "updated_at", "desc"],
    ],
    include: [
      {
        model: models.User,
        attributes: [
          "id",
          "name",
          "email",
          "facebook_id",
          "twitter_id",
          "google_id",
          "github_id",
        ],
        required: false,
        include: [
          {
            model: models.Image,
            as: "UserProfileImages",
            required: false,
            through: { attributes: [] },
          },
        ],
      },
      {
        model: models.PointRevision,
        required: false,
      },
      {
        model: models.PointQuality,
        required: false,
        include: [
          {
            model: models.User,
            attributes: ["id", "name", "email"],
            required: false,
          },
        ],
      },
      {
        model: models.Audio,
        required: false,
        attributes: ["id", "formats", "updated_at", "listenable"],
        as: "PointAudios",
      },
      {
        model: models.Post,
        required: false,
        attributes: ["id", "group_id"],
        include: [
          {
            model: models.Group,
            attributes: ["id", "configuration"],
            required: false,
          },
        ],
      },
    ],
  });
  if (!point) throw new Error("Can't find point");
  const [videos] = await Promise.all([
    resultOf<AttachedVideo[]>((done) =>
      models.Point.getVideosForPoints([point.id], done),
    ),
    completed((done) =>
      models.Point.setOrganizationUsersForPoints([point], done),
    ),
  ]);
  const PointVideos = videos ?? [];
  Object.assign(point.dataValues, { PointVideos });
  return Object.assign(point, { PointVideos });
}
