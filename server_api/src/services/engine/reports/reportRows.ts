import type { Group, Image, Point, Post } from "../../../models/instances.js";
import models from "../../../models/index.cjs";
import type { DbId } from "../../../models/methods.js";
import { lastImageUrl } from "../../../models/imageAssociations.js";

export type ReportGroup = Awaited<ReturnType<typeof reportGroup>>;
export type ReportPost = Awaited<ReturnType<typeof reportRows>>[number];
export type ReportPoint = NonNullable<ReportPost["Points"]>[number];

export async function reportGroup(id: DbId) {
  return models.Group.findByPk(id, {
    attributes: [
      "id",
      "name",
      "objectives",
      "language",
      "community_id",
      "configuration",
    ],
    include: [
      {
        model: models.Image,
        as: "GroupLogoImages",
        attributes: ["id", "formats"],
        through: { attributes: [] },
        required: false,
      },
    ],
    order: [
      [{ model: models.Image, as: "GroupLogoImages" }, "created_at", "desc"],
    ],
    rejectOnEmpty: true,
  });
}

export function imageUrl(image?: Pick<Image, "formats">, index = 0) {
  if (!image) return "";
  try {
    const url = lastImageUrl([image], index);
    return typeof url === "string" ? url : "";
  } catch {
    return "";
  }
}

const media = <K extends string>(association: K) => ({
  association,
  attributes: ["id", "formats"] as const,
  through: { attributes: [] },
  required: false,
});
export async function reportRows(
  group: Pick<Group, "id">,
  includeRegistration = false,
) {
  const userAttributes = ["id", "name", "email"] as const;
  // Admin reports include unpublished statuses, but never soft-deleted posts.
  // Loading revisions separately avoids multiplying every image by every revision.
  return models.Post.unscoped().findAll({
    where: { group_id: group.id, deleted: false },
    attributes: [
      "id",
      "name",
      "status",
      "description",
      "language",
      "location",
      "created_at",
      "data",
      "public_data",
      "counter_points",
      "counter_endorsements_down",
      "counter_endorsements_up",
    ],
    order: [
      ["created_at", "asc"],
      ["id", "asc"],
    ],
    include: [
      { model: models.Category, attributes: ["id", "name"], required: false },
      {
        model: models.User,
        attributes: includeRegistration
          ? [...userAttributes, "private_profile_data"]
          : userAttributes,
        required: true,
      },
      media("PostHeaderImages"),
      media("PostUserImages"),
      media("PostAudios"),
      media("PostVideos"),
      {
        model: models.Point,
        separate: true,
        attributes: [
          "id",
          "post_id",
          "content",
          "value",
          "language",
          "created_at",
          "public_data",
          "counter_quality_up",
          "counter_quality_down",
          "status",
        ],
        order: [
          ["counter_quality_up", "desc"],
          ["id", "asc"],
        ],
        include: [
          { model: models.User, attributes: userAttributes, required: false },
          media("PointAudios"),
          media("PointVideos"),
          {
            model: models.PointRevision,
            attributes: ["id", "point_id", "content"],
            separate: true,
            order: [
              ["created_at", "asc"],
              ["id", "asc"],
            ],
          },
        ],
      },
    ],
  });
}

function urls(media: { formats: string[] | null }[]) {
  return media.flatMap((item) => item.formats?.[0] || []);
}

export function pointMedia(point: ReportPoint) {
  return urls([...(point.PointVideos ?? []), ...(point.PointAudios ?? [])]);
}

export function postLinks(post: ReportPost, hostname?: string) {
  const images = [
    ...(post.PostHeaderImages ?? []),
    ...(post.PostUserImages ?? []),
  ]
    .map((image) => imageUrl(image))
    .filter(Boolean);
  const media = [
    ...(post.Points ?? []).flatMap(pointMedia),
    ...urls([...(post.PostVideos ?? []), ...(post.PostAudios ?? [])]),
  ];
  return {
    url: `https://${hostname || "yrpri.org"}/post/${post.id}`,
    images: images.join("\n"),
    media: media.join("\n"),
  };
}

export function postRatings(
  group: Pick<Group, "configuration">,
  post: Pick<Post, "public_data">,
) {
  return (group.configuration?.customRatings ?? []).map(({ name }, index) => {
    const totals = post.public_data?.ratings?.[index];
    return {
      name,
      count: totals?.count ?? 0,
      average: totals?.averageRating ?? 0,
    };
  });
}

export function latestText(
  point: Pick<Point, "content"> & { PointRevisions?: { content: string }[] },
) {
  return point.PointRevisions?.at(-1)?.content ?? point.content;
}
