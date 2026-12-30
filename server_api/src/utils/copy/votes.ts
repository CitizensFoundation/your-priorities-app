import models from "../../models/index.cjs";
import type { Post } from "../../models/instances.js";
import { refreshRating } from "../contentCounters.js";
import {
  fields,
  notify,
  type CopyContext,
  type PostDestination,
} from "./context.js";

export async function copyVotes(
  ctx: CopyContext,
  post_id: number,
  target: Post,
  destination: PostDestination,
  pointIds: Map<number, number>,
) {
  const { transaction, options } = ctx;
  if (options.skipEndorsementQualitiesAndRatings) return;
  const endorsements = await models.Endorsement.findAll({
    where: { post_id },
    transaction,
    order: [["id", "asc"]],
  });
  const copies = await models.Endorsement.bulkCreate(
    endorsements.map((row) => ({
      ...fields(row.toJSON()),
      post_id: target.id,
      group_id: destination.group_id,
    })),
    { transaction, returning: ["id", "user_id", "value"] },
  );
  for (const row of copies) {
    if (row.value === 0) continue;
    notify(ctx, destination, {
      type:
        row.value > 0
          ? "activity.post.endorsement.copied"
          : "activity.post.opposition.copied",
      // Sequelize can hydrate user_id under its generated association alias.
      userId: row.user_id ?? row.UserId,
      endorsementId: row.id,
    });
  }

  const ratings = await models.Rating.findAll({
    where: { post_id },
    transaction,
    order: [["id", "asc"]],
  });
  const rows = ratings.flatMap((row) => {
    const point_id = row.point_id === null ? null : pointIds.get(row.point_id);
    if (point_id === undefined) return [];
    return [{ ...fields(row.toJSON()), post_id: target.id, point_id }];
  });
  const copiedRatings = await models.Rating.bulkCreate(rows, {
    transaction,
    returning: ["id", "user_id", "point_id"],
  });
  for (const row of copiedRatings)
    notify(ctx, destination, {
      type: "activity.post.rating.copied",
      userId: row.user_id,
      pointId: row.point_id,
      ratingId: row.id,
    });
  for (const index of new Set(rows.map((row) => row.type_index)))
    await refreshRating(target, index, transaction);
}
