import { Op } from "sequelize";
import moment from "moment";
import models from "../../../models/index.cjs";
import type { YpRequest } from "../../../httpTypes.js";

export type CollectionScope = "group" | "community" | "domain";
export type Metric = "posts" | "points" | "votes";

function includeParent(scope: CollectionScope, id: string) {
  const parent = {
    model: models.Group,
    required: true,
    attributes: [],
  };
  if (scope === "group") return { ...parent, where: { id } };
  const community = {
    model: models.Community,
    required: true,
    attributes: [],
  };
  const ancestor =
    scope === "community"
      ? { ...community, where: { id } }
      : {
          ...community,
          include: [
            {
              model: models.Domain,
              where: { id },
              required: true,
              attributes: [],
            },
          ],
        };
  return { ...parent, include: [ancestor] };
}

async function records(
  metric: Metric,
  parent: ReturnType<typeof includeParent>,
) {
  const options = {
    attributes: ["created_at"] as const,
    order: ["created_at"] as const,
    include: [parent],
  };
  switch (metric) {
    case "posts":
      return models.Post.findAll(options);
    case "points":
      return models.Point.findAll({
        ...options,
        include: [
          {
            model: models.Post,
            required: true,
            attributes: [],
            include: [parent],
          },
        ],
      });
    case "votes":
      return models.AcActivity.findAll({
        ...options,
        where: {
          type: {
            [Op.in]: [
              "activity.post.opposition.new",
              "activity.post.endorsement.new",
              "activity.point.helpful.new",
              "activity.point.unhelpful.new",
            ],
          },
        },
      });
  }
}

function buckets(rows: { created_at: Date }[], format: string) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const date = moment(row.created_at).format(format);
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  return Array.from(counts, ([x, y]) => ({ x, y }));
}

export async function countModelRowsByTimePeriod(
  req: YpRequest,
  scope: CollectionScope,
  metric: Metric,
) {
  // The existing domain post and point keys omit an underscore.
  const separator = scope === "domain" && metric !== "votes" ? "" : "_";
  const key = `cachev4:stats_${metric}${separator}${req.params.id}_${scope}`;
  const cached = await req.redisClient.get(key);
  if (cached) return cached;
  const rows = await records(metric, includeParent(scope, req.params.id));
  if (!rows.length) return {};
  const result = {
    finalDays: buckets(rows, "YYYY-MM-DD"),
    finalMonths: buckets(rows, "YYYY-MM"),
    finalYears: buckets(rows, "YYYY"),
  };
  const ttl = parseInt(process.env.STATS_CACHE_TTL ?? "300");
  await req.redisClient.setEx(key, ttl > 0 ? ttl : 300, JSON.stringify(result));
  return result;
}
