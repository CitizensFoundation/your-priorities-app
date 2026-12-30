import { Op } from "sequelize";
import orderBy from "lodash/orderBy.js";
import models from "../../../models/index.cjs";
import { completed } from "../../../utils/callback.js";
import { scopeInclude, type Scope } from "./scope.js";
import { moderationItem } from "./moderationItem.js";

const where = (all = false) => ({
  deleted: false,
  [Op.or]: [
    { counter_flags: { [Op.gt]: all ? -1 : 0 } },
    { status: "in_moderation_queue" },
  ],
});
export async function countModeratedItems(scope: Scope) {
  const options = { where: where(), include: [scopeInclude(scope, [], [])] };
  const [posts, points] = await Promise.all([
    models.Post.unscoped().count(options),
    models.Point.unscoped().count(options),
  ]);
  return posts + points;
}

function parents(scope: Scope) {
  const user = ["id", "email"] as const;
  const collection = ["id", "name", "configuration"] as const;
  return [
    scopeInclude(scope, user, collection),
    scope.key === "userId"
      ? {
          model: models.Group,
          required: false,
          attributes: collection,
        }
      : { model: models.User, required: false, attributes: user },
  ] as const;
}

async function loadItems(scope: Scope, all: boolean) {
  const base = { where: where(all), limit: 7500 };
  const attributes = [
    "id",
    "created_at",
    "counter_flags",
    "language",
    "name",
    "data",
    "status",
    "public_data",
    "user_id",
  ] as const;
  const audio = {
    model: models.Audio,
    required: false,
    attributes: [
      "id",
      "formats",
      "updated_at",
      "listenable",
      "public_meta",
      "meta",
    ] as const,
    through: { attributes: [] },
  };
  const posts = await models.Post.unscoped().findAll({
    ...base,
    attributes: [...attributes, "description", "cover_media_type"],
    include: [
      ...parents(scope),
      {
        model: models.Image,
        required: false,
        as: "PostHeaderImages",
        attributes: ["formats", "updated_at"],
        through: { attributes: [] },
      },
      { ...audio, as: "PostAudios" },
    ],
    order: [
      ["created_at", "desc"],
      ["id", "desc"],
      [{ model: models.Image, as: "PostHeaderImages" }, "updated_at", "asc"],
      [{ model: models.Audio, as: "PostAudios" }, "updated_at", "desc"],
    ],
  });
  await completed((done) => models.Post.setVideosForPosts(posts, done));
  const points = await models.Point.unscoped().findAll({
    ...base,
    attributes: [...attributes, "post_id", "content"],
    include: [
      ...parents(scope),
      { ...audio, as: "PointAudios" },
      {
        model: models.PointRevision,
        required: false,
        attributes: ["id", "content"],
      },
    ],
    order: [
      ["created_at", "desc"],
      ["id", "desc"],
      [{ model: models.Audio, as: "PointAudios" }, "updated_at", "desc"],
      [models.PointRevision, "created_at", "asc"],
      [models.PointRevision, "id", "asc"],
    ],
  });
  await completed((done) => models.Point.setVideosForPoints(points, done));
  return [...posts, ...points];
}
export type ModeratedItem = Awaited<ReturnType<typeof loadItems>>[number];

export async function getModeratedItems(scope: Scope, all = false) {
  const items = (await loadItems(scope, all)).map(moderationItem);
  return all
    ? orderBy(items, ["created_at"], ["desc"])
    : orderBy(
        items,
        ["status", "counter_flags", "created_at"],
        ["asc", "desc", "desc"],
      );
}
