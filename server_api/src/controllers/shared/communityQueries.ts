import { Op, type IncludeOptions, type Order } from "sequelize";
import models from "../../models/index.cjs";

export const communityImages = (): IncludeOptions[] =>
  ["CommunityLogoImages", "CommunityHeaderImages"].map((as) => ({
    model: models.Image,
    as,
    attributes: models.Image.defaultAttributesPublic,
    required: false,
  }));

export const byCommunitySize = (): Order => [
  ["counter_users", "desc"],
  [{ model: models.Image, as: "CommunityLogoImages" }, "created_at", "asc"],
];
export const byCommunityImages = (): Order => [
  [{ model: models.Image, as: "CommunityLogoImages" }, "created_at", "asc"],
  [{ model: models.Image, as: "CommunityHeaderImages" }, "created_at", "asc"],
];

export function publicCommunities(): {
  access: { [Op.ne]: number };
  status: { [Op.ne]: string };
} {
  return {
    access: { [Op.ne]: models.Community.ACCESS_SECRET },
    status: { [Op.ne]: "hidden" },
  };
}

// The short folder summary is included in public listings as well. Keep private
// membership results in the separate, per-user Communities list.
export function childCommunities(): IncludeOptions {
  return {
    model: models.Community,
    as: "CommunityFolders",
    attributes: [
      "id",
      "name",
      "counter_users",
      "counter_posts",
      "counter_groups",
    ],
    where: publicCommunities(),
    required: false,
  };
}

export function parentFolder(): IncludeOptions {
  return {
    model: models.Community,
    as: "CommunityFolder",
    attributes: ["id", "name", "description"],
    required: false,
  };
}

export type CommunityRole = "CommunityAdmins" | "CommunityUsers";
export function communityMember(
  as: CommunityRole,
  userId: number,
): IncludeOptions {
  return {
    model: models.User,
    as,
    attributes: ["id"],
    where: { id: userId },
    required: true,
  };
}
