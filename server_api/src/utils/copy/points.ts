import {
  ids as associationIds,
  type CopyContext,
  type PostDestination,
  fields,
  media,
  notify,
} from "./context.js";
import models from "../../models/index.cjs";
import type { Point } from "../../models/instances.js";
import { cloneTranslationForPoint } from "../../services/utils/translation_cloning.js";

async function copyRevisions(
  ctx: CopyContext,
  source: Pick<Point, "id" | "content" | "public_data">,
  target: Point,
) {
  const { transaction } = ctx;
  const rows = await models.PointRevision.findAll({
    where: { point_id: source.id },
    order: [
      ["created_at", "asc"],
      ["id", "asc"],
    ],
    transaction,
  });
  if (rows.length)
    await models.PointRevision.bulkCreate(
      rows.map((row) => ({
        ...fields(row.toJSON()),
        point_id: target.id,
      })),
      { transaction },
    );
  await cloneTranslationForPoint(
    source,
    target,
    rows.at(-1)?.content ?? source.content,
    transaction,
  );
}

async function copyQualities(
  ctx: CopyContext,
  source: Pick<Point, "id">,
  target: Point,
  destination: PostDestination,
) {
  const { transaction } = ctx;
  const rows = await models.PointQuality.findAll({
    where: { point_id: source.id },
    order: [["id", "asc"]],
    transaction,
  });
  const copies = await models.PointQuality.bulkCreate(
    rows.map((row) => ({
      ...fields(row.toJSON()),
      point_id: target.id,
    })),
    { transaction, returning: ["id", "user_id", "value"] },
  );
  for (const row of copies) {
    if (row.value === 0) continue;
    notify(ctx, destination, {
      type:
        row.value > 0
          ? "activity.point.helpful.copied"
          : "activity.point.unhelpful.copied",
      userId: row.user_id ?? row.UserId,
      pointId: target.id,
      pointQualityId: row.id,
    });
  }
  await target.update(
    {
      counter_quality_up: rows.filter((row) => row.value > 0).length,
      counter_quality_down: rows.filter((row) => row.value < 0).length,
    },
    { transaction },
  );
}

export async function copyPoints(
  ctx: CopyContext,
  post_id: number,
  destination: PostDestination,
) {
  const { transaction, options } = ctx;
  const ids = new Map<number, number>();
  if (!options.copyPoints) return ids;
  const points = await models.Point.findAll({
    where: { post_id },
    transaction,
    order: [["id", "asc"]],
    include: [media("PointVideos"), media("PointAudios")],
  });
  for (const source of points) {
    const target = await models.Point.create(
      {
        ...fields(source.toJSON()),
        ...destination,
        post_status_change_id: null,
        parent_point_id: null,
        counter_quality_up: 0,
        counter_quality_down: 0,
      },
      { transaction },
    );
    ids.set(source.id, target.id);
    notify(ctx, destination, {
      type: "activity.point.copied",
      userId: target.user_id,
      pointId: target.id,
    });
    if (source.PointVideos?.length)
      await target.addPointVideos(associationIds(source.PointVideos), {
        transaction,
      });
    if (source.PointAudios?.length)
      await target.addPointAudios(associationIds(source.PointAudios), {
        transaction,
      });
    await copyRevisions(ctx, source, target);
    if (!options.skipEndorsementQualitiesAndRatings)
      await copyQualities(ctx, source, target, destination);
  }
  // Replies may precede their parents in the source. Never leave a link
  // across posts when a parent was unpublished or deleted.
  for (const source of points) {
    const parent = source.parent_point_id && ids.get(source.parent_point_id);
    if (parent)
      await models.Point.update(
        { parent_point_id: parent },
        {
          where: { id: ids.get(source.id), post_id: destination.post_id },
          transaction,
        },
      );
  }
  return ids;
}
