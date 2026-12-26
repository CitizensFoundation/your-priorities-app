import type { FindAttributeOptions } from "sequelize";
import seededShuffle from "knuth-shuffle-seeded";
import models from "../../models/index.cjs";
import type { Post } from "../../models/instances.js";
import { completed } from "../../utils/callback.js";
import type { ApiHandler } from "../../httpTypes.js";
import { sendGroupOrError } from "./responses.js";
import { getPostsWithAllFromIds } from "./postDetails.js";

function orderFor(filter: string) {
  switch (filter) {
    case "newest":
    case "random":
      return "created_at DESC";
    case "most_debated":
      return "counter_points DESC";
    case "oldest":
      return "created_at ASC";
    case "alphabetical":
      return "name ASC";
    default:
      return "(counter_endorsements_up-counter_endorsements_down) DESC";
  }
}
function ratingScore(post: Post, dimensions: number) {
  const fields = post.dataValues as typeof post.dataValues & {
    RatingAverage?: string;
    RatingCount?: string;
  };
  return Number(fields.RatingCount) > dimensions
    ? Number(fields.RatingAverage) || 0
    : 0;
}

export class GroupPostsController {
  static readonly search: ApiHandler = async (req, res) => {
    const posts = (
      await models.Post.search(req.params.term, req.params.id)
    ).filter((post) => !post.deleted);
    res.send({ posts, totalPostsCount: posts.length });
  };
  static readonly list: ApiHandler = async (req, res) => {
    const { id, filter, categoryId, status } = req.params;
    const { offset, randomSeed } = req.query;
    const key = [
      "cache",
      "posts",
      id,
      filter,
      categoryId,
      String(status),
      String(offset),
      String(randomSeed),
    ].join(":");
    try {
      const cached = await req.redisClient.get(key);
      if (cached) return res.send(JSON.parse(cached));
      if (!["open", "failed", "successful", "in_progress"].includes(status))
        return res.sendStatus(404);
      const group = await models.Group.findByPk(id, {
        attributes: ["id", "configuration"],
      });
      if (!group) return res.sendStatus(404);
      const order = orderFor(filter);
      const pageOffset = typeof offset === "string" ? parseInt(offset) || 0 : 0;
      const dimensions = group.configuration?.customRatings?.length ?? 0;
      const useRatings = filter === "top" && dimensions > 0;
      const attributes: FindAttributeOptions = useRatings
        ? {
            include: [
              [
                models.sequelize.literal(
                  '(SELECT AVG(value) FROM ratings AS rating WHERE rating.post_id = "Post".id)',
                ),
                "RatingAverage",
              ],
              [
                models.sequelize.literal(
                  '(SELECT COUNT(*) FROM ratings AS rating WHERE rating.post_id = "Post".id)',
                ),
                "RatingCount",
              ],
            ],
          }
        : [
            "id",
            "status",
            "name",
            "official_status",
            "language",
            "counter_endorsements_up",
            "counter_endorsements_down",
            "created_at",
          ];
      const result = await models.Post.scope(status).findAndCountAll({
        where: {
          group_id: id,
          deleted: false,
          ...(categoryId !== "null" && { category_id: categoryId }),
        },
        attributes,
        order: [models.sequelize.literal(order)],
        limit: useRatings ? 1500 : 20,
        offset: useRatings ? 0 : pageOffset,
      });
      const scores = new Map<number, number>();
      const sort = (posts: Post[]) => {
        if (filter === "random" && typeof randomSeed === "string" && randomSeed)
          return seededShuffle(posts, randomSeed);
        if (useRatings)
          return posts.sort(
            (a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0),
          );
        return posts;
      };
      let rows = result.rows;
      if (useRatings) {
        for (const post of rows)
          scores.set(post.id, ratingScore(post, dimensions));
        rows = sort(rows).slice(pageOffset, pageOffset + 20);
      }
      const posts = sort(await getPostsWithAllFromIds(rows, order));
      await completed((done) =>
        models.Post.setOrganizationUsersForPosts(posts, done),
      );
      const response = {
        posts,
        totalPostsCount: useRatings ? result.rows.length : result.count,
      };
      await req.redisClient.setEx(
        key,
        parseInt(process.env.POSTS_CACHE_TTL || "3"),
        JSON.stringify(response),
      );
      res.send(response);
    } catch (error) {
      sendGroupOrError(res, null, "getPostsFromGroup", req.user, error);
    }
  };
}
