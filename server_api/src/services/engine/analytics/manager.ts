import type { DbId } from "../../../models/methods.js";
import models from "../../../models/index.cjs";
import { send } from "./request.js";
import {
  communityData,
  domainData,
  groupData,
  postData,
  pointData,
} from "./utils.js";

export const collections = [
  "domains",
  "communities",
  "groups",
  "posts",
  "points",
] as const;
type Collection = (typeof collections)[number];

export function configured() {
  return !!(
    process.env.AC_ANALYTICS_KEY &&
    process.env.AC_ANALYTICS_BASE_URL &&
    process.env.AC_ANALYTICS_CLUSTER_ID
  );
}

async function submit<T extends { id: number }>(
  collection: Collection,
  rows: T[],
  payload: (row: T) => object,
) {
  if (!configured()) throw new Error("Missing analytics configuration");
  const {
    AC_ANALYTICS_BASE_URL: base,
    AC_ANALYTICS_CLUSTER_ID: cluster,
    AC_ANALYTICS_KEY: key,
  } = process.env;
  for (let i = 0; i < rows.length; i += 5) {
    await Promise.all(
      rows.slice(i, i + 5).map((row) =>
        send(
          {
            method: "POST",
            url: `${base}${collection}/${cluster}/${row.id}`,
            headers: { "X-API-KEY": key ?? "" },
            json: payload(row),
          },
          [200, 201, 202, 204],
        ),
      ),
    );
  }
}

const domain = {
  model: models.Domain,
  attributes: ["id", "default_locale"] as const,
  required: true,
};
function images<K extends string>(as: K) {
  return {
    model: models.Image,
    as,
    required: false,
    attributes: ["id", "formats"] as const,
    through: { attributes: [] },
  };
}
function parent(withMedia: boolean) {
  const community = {
    model: models.Community,
    attributes: ["id", "access", "default_locale"] as const,
    required: true,
    include: [domain, ...(withMedia ? [images("CommunityLogoImages")] : [])],
  };
  return {
    model: models.Group,
    attributes: ["id", "access"] as const,
    required: true,
    include: [community, ...(withMedia ? [images("GroupLogoImages")] : [])],
  };
}

type Filter = { id?: number };
const attributes = [
  "id",
  "name",
  "deleted",
  "created_at",
  "updated_at",
] as const;
const rows = {
  domains: (where: Filter) =>
    models.Domain.unscoped().findAll({
      where,
      attributes: [...attributes, "description", "default_locale"],
      order: [["id", "desc"]],
    }),
  communities: (where: Filter) =>
    models.Community.unscoped().findAll({
      where,
      attributes: [...attributes, "description", "default_locale"],
      include: [domain],
      order: [["id", "desc"]],
    }),
  groups: (where: Filter) =>
    models.Group.unscoped().findAll({
      where,
      attributes: [...attributes, "objectives"],
      include: [
        {
          model: models.Community,
          attributes: ["id", "default_locale"],
          required: true,
          include: [domain],
        },
      ],
      order: [["id", "desc"]],
    }),
  posts: (where: Filter) =>
    models.Post.unscoped().findAll({
      where,
      attributes: [
        ...attributes,
        "description",
        "group_id",
        "category_id",
        "status",
        "language",
        "user_id",
        "official_status",
        "public_data",
        "cover_media_type",
        "counter_endorsements_up",
        "counter_endorsements_down",
        "counter_points",
        "counter_flags",
      ],
      include: [
        {
          // An empty description falls back to the first visible reply.
          model: models.Point,
          attributes: ["id", "content"],
          required: false,
        },
        parent(true),
        images("PostHeaderImages"),
        {
          model: models.Video,
          as: "PostVideos",
          attributes: ["id", "formats", "public_meta"],
          required: false,
          include: [images("VideoImages")],
        },
        {
          model: models.Audio,
          as: "PostAudios",
          attributes: ["id", "formats"],
          required: false,
        },
      ],
      order: [
        ["id", "desc"],
        [{ model: models.Image, as: "PostHeaderImages" }, "updated_at", "asc"],
        [
          models.Group,
          { model: models.Image, as: "GroupLogoImages" },
          "created_at",
          "desc",
        ],
        [
          models.Group,
          models.Community,
          { model: models.Image, as: "CommunityLogoImages" },
          "created_at",
          "desc",
        ],
      ],
    }),
  points: (where: Filter) =>
    models.Point.unscoped().findAll({
      where,
      attributes: [
        ...attributes,
        "content",
        "user_id",
        "post_id",
        "value",
        "status",
        "counter_quality_up",
        "counter_quality_down",
        "counter_flags",
        "language",
      ],
      include: [
        {
          model: models.PointRevision,
          attributes: ["content", "value", "created_at"],
          required: false,
        },
        {
          model: models.Video,
          as: "PointVideos",
          attributes: ["id", "formats"],
          required: false,
        },
        {
          model: models.Audio,
          as: "PointAudios",
          attributes: ["id", "formats"],
          required: false,
        },
        {
          model: models.Post,
          attributes: [
            "id",
            "group_id",
            "category_id",
            "official_status",
            "status",
            "language",
            "deleted",
          ],
          required: true,
          include: [parent(false)],
        },
      ],
      order: [
        ["id", "desc"],
        [models.PointRevision, "created_at", "asc"],
        [{ model: models.Video, as: "PointVideos" }, "updated_at", "desc"],
        [{ model: models.Audio, as: "PointAudios" }, "updated_at", "desc"],
      ],
    }),
};
export type AnalyticsRow<K extends Collection> = Awaited<
  ReturnType<(typeof rows)[K]>
>[number];

export async function importCollection(collection: Collection, id?: DbId) {
  const where = id == null ? {} : { id: Number(id) };
  switch (collection) {
    case "domains":
      return submit(collection, await rows.domains(where), domainData);
    case "communities":
      return submit(collection, await rows.communities(where), communityData);
    case "groups":
      return submit(collection, await rows.groups(where), groupData);
    case "posts":
      return submit(collection, await rows.posts(where), postData);
    case "points":
      return submit(collection, await rows.points(where), pointData);
  }
}

export async function updateCollection(
  job: Partial<
    Record<"domainId" | "communityId" | "groupId" | "postId" | "pointId", DbId>
  >,
) {
  if (!configured()) return;
  if (job.domainId) return importCollection("domains", job.domainId);
  if (job.communityId) return importCollection("communities", job.communityId);
  if (job.groupId) return importCollection("groups", job.groupId);
  if (job.postId) return importCollection("posts", job.postId);
  if (job.pointId) return importCollection("points", job.pointId);
  throw new Error("Missing collection for analytics update");
}
