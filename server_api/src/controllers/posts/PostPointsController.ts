import models from "../../models/index.cjs";
import { Op } from "sequelize";
import type { ApiHandler } from "../../httpTypes.js";
import { countPublishedPoints } from "../../utils/groupPostCache.js";
import { sendPostOrError } from "./responses.js";
import {
  pointCacheKey,
  getPostPoints,
  attachPointMediaAndOrganizations,
} from "./points.js";

export class PostPointsController {
  static readonly recent: ApiHandler = async (req, res) => {
    const { latestPointCreatedAt } = req.query;
    if (
      typeof latestPointCreatedAt !== "string" ||
      !latestPointCreatedAt ||
      latestPointCreatedAt === "undefined"
    )
      return res.send([]);
    try {
      const points = await models.Point.findAll({
        where: {
          post_id: req.params.id,
          created_at: {
            [Op.gt]: new Date(latestPointCreatedAt),
          },
          status: "published",
        },
        attributes: { exclude: ["ip_address", "user_agent"] },
        order: [
          ["created_at", "asc"],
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
            attributes: { exclude: ["ip_address", "user_agent"] },
            required: false,
          },
          {
            model: models.Audio,
            required: false,
            attributes: ["id", "formats", "updated_at", "listenable"],
            as: "PointAudios",
          },
          {
            model: models.PointQuality,
            attributes: { exclude: ["ip_address", "user_agent"] },
            required: false,
            include: [
              {
                model: models.User,
                attributes: ["id", "name"],
                required: false,
              },
            ],
          },
          {
            model: models.Post,
            required: false,
          },
        ],
      });
      await attachPointMediaAndOrganizations(points);
      res.send(points);
    } catch (error) {
      sendPostOrError(res, null, "newPoints", req.user, error);
    }
  };
  static readonly list: ApiHandler = async (req, res) => {
    try {
      if (req.query.countOnly === "true") {
        const count = await countPublishedPoints(models, Number(req.params.id));
        return res.send({ count });
      }
      const key = await pointCacheKey(req);
      const cached = key && (await req.redisClient.get(key));
      if (cached) return res.send(JSON.parse(cached));
      const info = await getPostPoints(req);
      if (key)
        await req.redisClient.setEx(
          key,
          parseInt(process.env.POINTS_CACHE_TTL || "3"),
          JSON.stringify(info),
        );
      res.send(info);
    } catch (error) {
      sendPostOrError(res, null, "viewPoints", req.user, error);
    }
  };
}
