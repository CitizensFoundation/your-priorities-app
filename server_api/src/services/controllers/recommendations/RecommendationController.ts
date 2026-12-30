import moment from "moment";
import { Op } from "sequelize";
import models from "../../../models/index.cjs";
import type { ApiHandler } from "../../../httpTypes.js";
import {
  getRecommendationFor,
  reportRecommendationError,
} from "../../engine/recommendations/client.js";
import { recommendedPosts } from "./recommendedPosts.js";

function recommendations(
  key: "domain_id" | "community_id" | "group_id",
): ApiHandler {
  return async (req, res) => {
    try {
      const ids = await getRecommendationFor(
        req.user?.id ?? -1,
        { [key]: Number(req.params.id) },
        {
          name: "date",
          after: moment().subtract(1000, "months").toISOString(),
        },
        req,
      );
      if (!ids.length) return res.send([]);
      res.send(
        await recommendedPosts(ids.slice(0, 7), {
          [key]: Number(req.params.id),
        }),
      );
    } catch (error) {
      reportRecommendationError(error);
      res.send([]);
    }
  };
}

export class RecommendationController {
  static readonly domain = recommendations("domain_id");
  static readonly community = recommendations("community_id");
  static readonly group = recommendations("group_id");
  static readonly post: ApiHandler = async (req, res) => {
    const groupId = req.params.id;
    const key =
      "cache:getPostRecommendations:" +
      groupId +
      ":userId:" +
      (req.user?.id ?? "notLoggedIn");
    try {
      const cached = await req.redisClient.get(key);
      if (cached) return res.send(JSON.parse(cached));
      const group = await models.Group.findByPk(groupId, {
        attributes: ["id", "configuration"],
      });
      if (!group) return res.send({ recommendations: [], groupId });
      const days = group.configuration?.maxDaysBackForRecommendations;
      const dates = days
        ? {
            name: "date",
            after: moment()
              .subtract(Math.abs(parseInt(String(days), 10)), "days")
              .toISOString(),
          }
        : null;
      const ids = await getRecommendationFor(
        req.user?.id ?? -1,
        { group_id: group.id },
        dates,
        req,
      );
      const posts = ids.length
        ? await models.Post.findAll({
            where: { id: { [Op.in]: ids } },
            attributes: ["id", "name", "description"],
            include: [
              {
                model: models.Group,
                required: true,
                attributes: models.Group.defaultAttributesPublic,
                where: { id: group.id },
              },
            ],
          })
        : [];
      posts.sort((left, right) => ids.indexOf(left.id) - ids.indexOf(right.id));
      const result = { recommendations: posts, groupId };
      await req.redisClient
        .setEx(
          key,
          parseInt(process.env.RECOMMENDATIONS_CACHE_TTL || "5", 10),
          JSON.stringify(result),
        )
        .catch(reportRecommendationError);
      res.send(result);
    } catch (error) {
      reportRecommendationError(error);
      res.send({ recommendations: [], groupId });
    }
  };
}
