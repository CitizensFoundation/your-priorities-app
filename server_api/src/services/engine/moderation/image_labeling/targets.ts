import models from "../../../../models/index.cjs";
import type { ModerationJob } from "../../../workers/jobTypes.js";
import { targetId } from "../../content/target.js";

export type ReviewTarget = NonNullable<
  Awaited<ReturnType<typeof reviewTarget>>
>;
const image = {
  attributes: ["id", "formats"] as const,
  joinTableAttributes: [],
};
const videos = {
  attributes: ["id", "meta"] as const,
  joinTableAttributes: [],
  include: [
    {
      model: models.Image,
      as: "VideoImages" as const,
      required: false,
      attributes: image.attributes,
      through: { attributes: [] },
    },
  ],
};
const group = {
  model: models.Group,
  required: false,
  attributes: ["id"] as const,
  include: [
    {
      model: models.Community,
      attributes: ["id"] as const,
      required: false,
      include: [
        { model: models.Domain, required: false, attributes: ["id"] as const },
      ],
    },
  ],
};

export async function reviewTarget(job: ModerationJob) {
  if (job.type === "post-review-and-annotate-images") {
    const record = await models.Post.findByPk(targetId(job.postId, "postId"), {
      include: [group],
    });
    if (!record) return;
    return {
      record,
      images: [
        ...(await record.getPostImages(image)),
        ...(await record.getPostHeaderImages(image)),
        ...(await record.getPostUserImages(image)),
      ],
      videos: await record.getPostVideos(videos),
    };
  }
  if (job.type === "point-review-and-annotate-images") {
    const record = await models.Point.findByPk(
      targetId(job.pointId, "pointId"),
      {
        include: [
          {
            model: models.Post,
            required: false,
            attributes: ["id"],
            include: [group],
          },
        ],
      },
    );
    if (!record) return;
    return { record, images: [], videos: await record.getPointVideos(videos) };
  }
  const id = targetId(job.collectionId, "collectionId");
  if (job.collectionType === "community") {
    const record = await models.Community.findByPk(id);
    if (!record) return;
    return {
      record,
      images: [
        ...(await record.getCommunityLogoImages(image)),
        ...(await record.getCommunityHeaderImages(image)),
      ],
      videos: await record.getCommunityLogoVideos(videos),
    };
  }
  if (job.collectionType !== "group")
    throw new Error("Unknown image moderation collection");
  const record = await models.Group.findByPk(id);
  if (!record) return;
  const categories = await record.getCategories({
    attributes: ["id"],
    include: [
      {
        model: models.Image,
        as: "CategoryIconImages",
        required: false,
        attributes: image.attributes,
        through: { attributes: [] },
      },
    ],
  });
  return {
    record,
    images: [
      ...(await record.getGroupLogoImages(image)),
      ...(await record.getGroupHeaderImages(image)),
      ...categories.flatMap((category) => category.CategoryIconImages ?? []),
    ],
    videos: await record.getGroupLogoVideos(videos),
  };
}
