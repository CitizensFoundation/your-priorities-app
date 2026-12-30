import type { Category, Group, Image } from "../../models/instances.js";

// Public listings can come from Redis (plain JSON) or Sequelize (dataValues).
export interface DirectoryGroup extends Pick<Group, "id" | "configuration"> {
  dataValues?: object;
  Categories?: Pick<Category, "name">[];
  GroupLogoImages?: Pick<Image, "id" | "formats">[];
  GroupHeaderImages?: Pick<Image, "id" | "formats">[];
}
