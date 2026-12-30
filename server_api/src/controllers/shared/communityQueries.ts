import { Op } from "sequelize";
import type { Community } from "../../models/instances.js";
import type { Order } from "../../models/queries.js";
import models from "../../models/index.cjs";

export const communityImages = () =>
  (["CommunityLogoImages", "CommunityHeaderImages"] as const).map((as) => ({
    model: models.Image,
    as,
    attributes: models.Image.defaultAttributesPublic,
    required: false,
  }));

export const byCommunitySize = () =>
  [
    ["counter_users", "desc"],
    [{ model: models.Image, as: "CommunityLogoImages" }, "created_at", "asc"],
  ] as const satisfies Order<Community>;
export const byCommunityImages = () =>
  [
    [{ model: models.Image, as: "CommunityLogoImages" }, "created_at", "asc"],
    [{ model: models.Image, as: "CommunityHeaderImages" }, "created_at", "asc"],
  ] as const satisfies Order<Community>;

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
export function childCommunities() {
  return {
    model: models.Community,
    as: "CommunityFolders" as const,
    attributes: [
      "id",
      "name",
      "counter_users",
      "counter_posts",
      "counter_groups",
    ] as const,
    where: publicCommunities(),
    required: false,
  };
}

export function parentFolder() {
  return {
    model: models.Community,
    as: "CommunityFolder" as const,
    attributes: ["id", "name", "description"] as const,
    required: false,
  };
}

export type CommunityRole = "CommunityAdmins" | "CommunityUsers";
export function communityMember(as: CommunityRole, userId: number) {
  return {
    model: models.User,
    as,
    attributes: ["id"] as const,
    where: { id: userId },
    required: true,
  };
}
