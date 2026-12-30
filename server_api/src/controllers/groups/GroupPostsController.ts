import { isNavigationStatus } from "../posts/navigation.js";
import { postOrderSql } from "../shared/postOrder.js";
import type { Selection } from "../../models/queries.js";
import seededShuffle from "knuth-shuffle-seeded";
import models from "../../models/index.cjs";
import type { Post } from "../../models/instances.js";
import { completed } from "../../utils/callback.js";
import type { ApiHandler } from "../../httpTypes.js";
import { sendGroupOrError } from "./responses.js";
import { getPostsWithAllFromIds } from "./postDetails.js";
import { readGroupPostsPage } from "../../utils/groupPostCache.js";
import log from "../../utils/loggerTs.js";

function ratingScore(fields: object, dimensions: number) {
  if (!("RatingCount" in fields && "RatingAverage" in fields)) return 0;
  return Number(fields.RatingCount) > dimensions
    ? Number(fields.RatingAverage) || 0
    : 0;
}

export class GroupPostsController {
  static readonly search: ApiHandler = async (req, res) => {
    const posts = await models.Post.search(req.params.term, req.params.id);
    res.send({ posts, totalPostsCount: posts.length });
  };
  static readonly list: ApiHandler = async (req, res) => {
    const { id, filter, categoryId, status } = req.params;
    const { offset, randomSeed } = req.query;
    try {
      if (!isNavigationStatus(status)) return res.sendStatus(404);
      const cached = await readGroupPostsPage(req.redisClient, id, [
        filter,
        categoryId,
        status,
        typeof offset === "string" ? offset : undefined,
        typeof randomSeed === "string" ? randomSeed : undefined,
      ]).catch((error: unknown) => {
        log.warn("Could not read group posts cache", { error, groupId: id });
        return undefined;
      });
      if (cached?.page) return res.send(cached.page);
      const group = await models.Group.findByPk(id, {
        attributes: ["id", "configuration"],
      });
      if (!group) return res.sendStatus(404);
      const order = postOrderSql(filter, '"Post"');
      const pageOffset = typeof offset === "string" ? parseInt(offset) || 0 : 0;
      const dimensions = group.configuration?.customRatings?.length ?? 0;
      const useRatings = filter === "top" && dimensions > 0;
      const attributes = (
        useRatings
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
            ]
      ) satisfies Selection<Post>;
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
      const sort = <T extends { id: number }>(posts: T[]) => {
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
          scores.set(post.id, ratingScore(post.dataValues, dimensions));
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
      await cached?.save?.(response).catch((error: unknown) => {
        log.warn("Could not cache group posts", { error, groupId: id });
      });
      res.send(response);
    } catch (error) {
      sendGroupOrError(res, null, "getPostsFromGroup", req.user, error);
    }
  };
}
