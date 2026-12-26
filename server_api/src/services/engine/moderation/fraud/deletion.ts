import type { Transaction } from "sequelize";
import models from "../../../../models/index.cjs";
import { refreshRating } from "../../../../utils/contentCounters.js";
import type { Collection, FraudItem } from "./types.js";

// Prefer the first identified participant. For anonymous-only clusters the
// historical survivor is the newest row. A rating has a survivor per dimension.
function duplicates(rows: FraudItem[]) {
  const sorted = [...rows].sort(
    (a, b) => +new Date(a.created_at) - +new Date(b.created_at) || a.id - b.id,
  );
  const keep =
    sorted.find(
      (row) =>
        row.User?.email && !row.User.email.includes("_anonymous@citizens.i"),
    ) ?? sorted.at(-1);
  return sorted.filter((item) => item !== keep);
}

export function itemsToRemove(
  items: FraudItem[],
  ratings: boolean,
  single: boolean,
) {
  if (items.length === 1 && single) return items;
  if (!ratings) return duplicates(items);
  const byDimension = new Map<number | undefined, FraudItem[]>();
  for (const item of items) {
    const group = byDimension.get(item.type_index);
    if (group) group.push(item);
    else byDimension.set(item.type_index, [item]);
  }
  return [...byDimension.values()].flatMap(duplicates);
}

export async function softDelete(
  collection: Collection,
  items: FraudItem[],
  transaction: Transaction,
) {
  const options = {
    where: { id: items.map((item) => item.id), deleted: false },
    transaction,
  };
  const changes = { deleted: true };
  const update = () => {
    switch (collection) {
      case "posts":
        return models.Post.update(changes, options);
      case "points":
        return models.Point.update(changes, options);
      case "ratings":
        return models.Rating.update(changes, options);
      case "endorsements":
        return models.Endorsement.update(changes, options);
      case "pointQualities":
        return models.PointQuality.update(changes, options);
    }
  };
  const [affected] = await update();
  if (affected !== items.length) throw new Error("Fraud selection changed");
}

export async function recountRatings(
  items: FraudItem[],
  transaction: Transaction,
) {
  const indices = new Map<number, Set<number>>();
  for (const item of items) {
    if (item.post_id == null || item.type_index == null)
      throw new Error("Missing rating dimension");
    const set = indices.get(item.post_id) ?? new Set();
    set.add(item.type_index);
    indices.set(item.post_id, set);
  }
  for (const [postId, dimensions] of indices) {
    const post = await models.Post.findByPk(postId, {
      attributes: ["id", "public_data"],
      transaction,
      rejectOnEmpty: true,
    });
    for (const index of dimensions)
      await refreshRating(post, index, transaction);
  }
}
