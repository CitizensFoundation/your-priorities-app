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
  if (endorsements.length)
    await models.Endorsement.bulkCreate(
      endorsements.map((row) => ({
        ...fields(row.toJSON()),
        post_id: target.id,
        group_id: destination.group_id,
      })),
      { transaction },
    );
  for (const row of endorsements)
    notify(ctx, destination, {
      type:
        row.value > 0
          ? "activity.post.endorsement.copied"
          : "activity.post.opposition.copied",
      userId: row.user_id,
    });

  const ratings = await models.Rating.findAll({
    where: { post_id },
    transaction,
    order: [["id", "asc"]],
  });
  const rows = ratings.flatMap((row) => {
    const point_id = row.point_id === null ? null : pointIds.get(row.point_id);
    if (point_id === undefined) return [];
    notify(ctx, destination, {
      type: "activity.post.rating.copied",
      userId: row.user_id,
      pointId: point_id,
    });
    return [{ ...fields(row.toJSON()), post_id: target.id, point_id }];
  });
  if (rows.length) await models.Rating.bulkCreate(rows, { transaction });
  for (const index of new Set(rows.map((row) => row.type_index)))
    await refreshRating(target, index, transaction);
}
