import { Op } from "sequelize";
import type db from "../models/index.cjs";

// The automatic author vote consumes an allowance even before publication.
// Return its group in the same snapshot as the other votes. The public Post
// scope and non-session lookups (e.g. password reset) stay published-only.
export function getSessionEndorsements(
  models: Pick<typeof db, "Endorsement" | "Post">, userId: number, includeOwnModerated: boolean
) {
  return models.Endorsement.findAll({
    where: { user_id: userId },
    attributes: ["id", "value", "post_id"],
    include: [{
      model: includeOwnModerated ? models.Post.unscoped() : models.Post,
      required: true,
      attributes: ["group_id"],
      where: includeOwnModerated ? {
        deleted: false,
        [Op.or]: [{ status: "published" }, { status: "blocked", user_id: userId }],
      } : undefined,
    }],
  });
}
