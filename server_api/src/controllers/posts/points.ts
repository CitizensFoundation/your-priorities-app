import models from "../../models/index.cjs";
import { Op } from "sequelize";
import type { YpRequest } from "../../httpTypes.js";
import type { VideoOwner } from "../../models/contentVideos.js";
import type { WithAuthor } from "../../models/organizationUsers.js";
import { completed } from "../../utils/callback.js";

function pointPage(id: string, value: number, offset: unknown) {
  return models.Point.findAndCountAll({
    where: { post_id: id, value, status: "published" },
    attributes: ["id"],
    order: [
      models.sequelize.literal(
        "(counter_quality_up-counter_quality_down) desc",
      ),
    ],
    limit: 100,
    offset: typeof offset === "string" ? Math.max(0, parseInt(offset) || 0) : 0,
  });
}

export async function attachPointMediaAndOrganizations(
  points: (VideoOwner & WithAuthor)[],
) {
  await Promise.all([
    completed((done) => models.Point.setVideosForPoints(points, done)),
    completed((done) =>
      models.Point.setOrganizationUsersForPoints(points, done),
    ),
  ]);
}

export async function getPostPoints(req: YpRequest) {
  const { id } = req.params;
  const [up, down] = await Promise.all([
    pointPage(id, 1, req.query.offsetUp),
    pointPage(id, -1, req.query.offsetDown),
  ]);
  const ids = [...up.rows, ...down.rows].map((point) => point.id);
  const points = await models.Point.findAll({
    where: { id: { [Op.in]: ids } },
    attributes: [
      "id",
      "name",
      "content",
      "user_id",
      "value",
      "counter_quality_up",
      "counter_quality_down",
      "embed_data",
      "language",
      "created_at",
      "public_data",
    ],
    order: [
      models.sequelize.literal(
        "(counter_quality_up-counter_quality_down) desc",
      ),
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
          "facebook_id",
          "twitter_id",
          "google_id",
          "github_id",
        ],
        required: true,
        include: [
          {
            model: models.Image,
            as: "UserProfileImages",
            attributes: ["id", "formats"],
            required: false,
            through: { attributes: [] },
          },
        ],
      },
      {
        model: models.PointRevision,
        attributes: ["content", "value", "embed_data", "created_at"],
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
    ],
  });
  await attachPointMediaAndOrganizations(points);
  return { points, count: up.count + down.count };
}

export async function pointCacheKey(req: YpRequest) {
  if (process.env.DISABLE_POST_POINTS_CACHE) return;
  if (
    req.user &&
    (await req.redisClient.get("newUserPoint_" + req.user.id)) != null
  )
    return;
  const { offsetUp, offsetDown } = req.query;
  return (
    "cache:post_points:" +
    req.params.id +
    (offsetUp ? ":offsetup:" + offsetUp : "") +
    ":" +
    (offsetDown ? ":offsetdown:" + offsetDown : "")
  );
}
