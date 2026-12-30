import {
  ids as associationIds,
  fields,
  media,
  notify,
  type CopyContext,
  type Destination,
  type PostDestination,
} from "./context.js";
import models from "../../models/index.cjs";
import type { Post } from "../../models/instances.js";
import type { DbId } from "../../models/methods.js";
import { cloneTranslationForPost } from "../../services/utils/translation_cloning.js";
import { refreshPost } from "../contentCounters.js";
import { copyPoints } from "./points.js";
import { copyVotes } from "./votes.js";

async function copyActivities(
  ctx: CopyContext,
  post_id: number,
  destination: PostDestination,
  pointIds: Map<number, number>,
) {
  const { transaction } = ctx;
  const activities = await models.AcActivity.findAll({
    where: { post_id, invite_id: null, post_status_change_id: null },
    order: [["id", "asc"]],
    transaction,
  });
  const rows = activities.flatMap((row) => {
    const point_id = row.point_id === null ? null : pointIds.get(row.point_id);
    if (point_id === undefined) return [];
    return [{ ...fields(row.toJSON()), ...destination, point_id }];
  });
  if (rows.length) await models.AcActivity.bulkCreate(rows, { transaction });
}

async function copyPostMedia(
  ctx: CopyContext,
  source: Partial<
    Record<
      | "PostHeaderImages"
      | "PostUserImages"
      | "PostImages"
      | "PostVideos"
      | "PostAudios",
      { id: number }[]
    >
  >,
  target: Post,
) {
  const { transaction } = ctx;
  if (source.PostImages?.length)
    await target.addPostImages(associationIds(source.PostImages), {
      transaction,
    });
  if (source.PostUserImages?.length)
    await target.addPostUserImages(associationIds(source.PostUserImages), {
      transaction,
    });
  if (source.PostHeaderImages?.length)
    await target.addPostHeaderImages(associationIds(source.PostHeaderImages), {
      transaction,
    });
  if (source.PostVideos?.length)
    await target.addPostVideos(associationIds(source.PostVideos), {
      transaction,
    });
  if (source.PostAudios?.length)
    await target.addPostAudios(associationIds(source.PostAudios), {
      transaction,
    });
}

export async function duplicatePost(
  ctx: CopyContext,
  id: DbId,
  scope: Destination,
  categories?: Map<number, number>,
) {
  const { transaction, options } = ctx;
  const source = await models.Post.findByPk(id, {
    include: (
      [
        "PostImages",
        "PostUserImages",
        "PostHeaderImages",
        "PostVideos",
        "PostAudios",
      ] as const
    ).map(media),
    transaction,
  });
  if (!source) throw new Error("Source post not found");
  let category_id = source.category_id;
  if (options.toCategoryId !== undefined) {
    const category = await models.Category.findOne({
      where: { id: options.toCategoryId, group_id: scope.group_id },
      transaction,
    });
    if (!category) throw new Error("Category outside target group");
    category_id = category.id;
  } else if (category_id && source.group_id !== scope.group_id)
    category_id = categories?.get(category_id) ?? null;

  const values = fields(source.toJSON());
  if (values.public_data) delete values.public_data.ratings;
  const target = await models.Post.create(
    {
      ...values,
      group_id: scope.group_id,
      category_id,
      counter_endorsements_up: 0,
      counter_endorsements_down: 0,
      counter_points: 0,
      ...(options.skipActivities && {
        counter_all_activities: 0,
        counter_main_activities: 0,
        counter_impressions: 0,
      }),
    },
    { transaction },
  );
  const destination = { ...scope, post_id: target.id };
  notify(ctx, destination, {
    type: "activity.post.copied",
    userId: source.user_id,
  });
  await copyPostMedia(ctx, source, target);
  await cloneTranslationForPost(source, target, transaction);
  const revisions = await models.PostRevision.findAll({
    where: { post_id: source.id },
    transaction,
    order: [
      ["created_at", "asc"],
      ["id", "asc"],
    ],
  });
  if (revisions.length)
    await models.PostRevision.bulkCreate(
      revisions.map((row) => ({
        ...fields(row.toJSON()),
        post_id: target.id,
      })),
      { transaction },
    );

  const pointIds = await copyPoints(ctx, source.id, destination);
  await copyVotes(ctx, source.id, target, destination, pointIds);
  if (!options.skipActivities)
    await copyActivities(ctx, source.id, destination, pointIds);
  await refreshPost(target.id, transaction);
  await target.reload({ transaction });
  if (options.resetEndorsementCounters)
    await target.update(
      {
        counter_endorsements_up: 0,
        counter_endorsements_down: 0,
      },
      { transaction },
    );
  return target;
}
