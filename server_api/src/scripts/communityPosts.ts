import { Op, type Transaction } from "sequelize";
import type { Database } from "../models/types.js";
import { selectCommunityGroups } from "../utils/contentSelection.js";
import { CommandError } from "./command.js";
import { ContentChanged } from "./contentSelection.js";

// Sequelize bulk updates ignore includes. Keep the writes in explicit ID
// batches, but never lock a reply before the last batch of posts.
const batchSize = 500;
async function lockBatches(read: (after: number) => Promise<{ id: number }[]>) {
  const batches: number[][] = [];
  let last = 0;
  let count = 0;
  // Retain only numeric IDs between pages.
  while (true) {
    const rows = await read(last);
    if (!rows.length) break;
    batches.push(rows.map(({ id }) => id));
    count += rows.length;
    if (rows.length < batchSize) break;
    last = rows[rows.length - 1].id;
  }
  return { batches, count };
}

export async function communityPosts(
  db: Database,
  communityId: number,
  transaction: Transaction,
  includePoints = false,
) {
  const groups = await selectCommunityGroups(db, communityId, transaction);
  const where = { group_id: groups.ids };
  const selection = {
    attributes: ["id"],
    order: [["id", "asc"]],
    transaction,
    raw: true,
    limit: batchSize,
  } as const;
  const posts = await lockBatches((after) =>
    db.Post.findAll({
      ...selection,
      where: { ...where, id: { [Op.gt]: after } },
      lock: transaction.LOCK.UPDATE,
    }),
  );
  const include = [
    { model: db.Post, attributes: [], required: true, where },
  ] as const;
  const points = includePoints
    ? await lockBatches((after) =>
        db.Point.findAll({
          ...selection,
          include,
          where: { id: { [Op.gt]: after } },
          lock: { level: transaction.LOCK.UPDATE, of: db.Point },
        }),
      )
    : undefined;

  await groups.lock(transaction.LOCK.SHARE);
  // The shared selection also supports cleanup of deleted communities.
  // These commands require the community to still be active.
  if (
    !(await db.Community.findByPk(communityId, {
      attributes: ["id"],
      transaction,
    }))
  )
    throw new CommandError("Community not found");
  // Locked rows cannot leave. Retry for arrivals instead of locking a
  // new discussion behind its group.
  if (
    posts.count !== (await db.Post.count({ where, transaction })) ||
    (points &&
      points.count !== (await db.Point.count({ include, transaction })))
  )
    throw new ContentChanged();
  return { posts: posts.batches, points: points?.batches ?? [] };
}
