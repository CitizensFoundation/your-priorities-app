import type { Transaction } from "sequelize";
import models from "../../../../models/index.cjs";
import type { Collection, FraudItem } from "./types.js";

type Selection =
  { ids: number[]; transaction: Transaction } | { ids: number[]; audit: true };

const roots = {
  posts: models.Post,
  points: models.Point,
  pointQualities: models.PointQuality,
  endorsements: models.Endorsement,
  ratings: models.Rating,
};

function changedSelection(): never {
  throw new Error(
    "Fraud selection does not belong to this community or has changed",
  );
}

type ParentKeys = Pick<FraudItem, "id" | "Post" | "Point">;

async function lockParents(rows: ParentKeys[], transaction: Transaction) {
  const posts = new Set<number>();
  const points = new Set<number>();
  for (const row of rows) {
    const post = row.Post ?? row.Point?.Post;
    if (!post) changedSelection();
    posts.add(post.id);
    if (row.Point) points.add(row.Point.id);
  }
  const options = {
    attributes: ["id"] as const,
    order: [["id", "asc"]] as const,
    lock: transaction.LOCK.UPDATE,
    transaction,
  };
  const lockedPosts = await models.Post.findAll({
    ...options,
    where: { id: [...posts] },
  });
  if (lockedPosts.length !== posts.size) changedSelection();
  if (points.size) {
    const lockedPoints = await models.Point.findAll({
      ...options,
      where: { id: [...points] },
    });
    if (lockedPoints.length !== points.size) changedSelection();
  }
}

function sameParents(row: FraudItem, before: ParentKeys) {
  return (
    row.id === before.id &&
    row.Post?.id === before.Post?.id &&
    row.Point?.id === before.Point?.id &&
    row.Point?.Post?.id === before.Point?.Post?.id
  );
}

// A community predicate on an optional include only filters the nested object.
// Require each ancestor so a row outside this community never reaches the scan.
export async function fraudRows(
  collection: Collection,
  communityId: number,
  selection?: Selection,
) {
  const audit = selection && "audit" in selection;
  const locked =
    selection && "transaction" in selection ? selection : undefined;
  const group = {
    model: audit ? models.Group.unscoped() : models.Group,
    attributes: ["id"] as const,
    required: true,
    where: { community_id: communityId },
    include: [
      {
        model: models.Community,
        attributes: [],
        required: true,
        where: { id: communityId },
      },
    ],
  };
  const post = {
    model: audit ? models.Post.unscoped() : models.Post,
    attributes: ["id", "name"] as const,
    required: true,
    include: [group],
  };
  const point = {
    model: audit ? models.Point.unscoped() : models.Point,
    attributes: ["id"] as const,
    required: true,
    include: [post],
  };
  // Users are optional. Fetch them separately on deletes, after locking
  // the selected rows and their discussion parents.
  const include = <T>(parent: T) =>
    locked
      ? [parent]
      : [
          {
            model: models.User,
            attributes: ["id", "email"] as const,
            required: false,
          },
          parent,
        ];
  const details = [
    "id",
    "created_at",
    "user_id",
    "user_agent",
    "ip_address",
    "data",
  ] as const;
  const query = {
    ...(selection && { where: { id: selection.ids } }),
    ...(locked && {
      transaction: locked.transaction,
      order: [["id", "asc"]] as const,
    }),
  };
  const find = async <const F extends typeof details | readonly ["id"]>(
    fields: F,
    forUpdate: boolean,
  ) => {
    const options = {
      ...query,
      ...(locked &&
        forUpdate && {
          lock: {
            level: locked.transaction.LOCK.UPDATE,
            of: roots[collection],
          },
        }),
    };
    switch (collection) {
      case "posts":
        return (audit ? models.Post.unscoped() : models.Post).findAll({
          ...options,
          include: include(group),
          attributes: [...fields, "group_id", "name"],
        });
      case "points":
        return (audit ? models.Point.unscoped() : models.Point).findAll({
          ...options,
          include: include(post),
          attributes: [...fields, "post_id"],
        });
      case "pointQualities":
        return (
          audit ? models.PointQuality.unscoped() : models.PointQuality
        ).findAll({
          ...options,
          include: include(point),
          attributes: [...fields, "point_id", "value"],
        });
      case "endorsements":
        return (
          audit ? models.Endorsement.unscoped() : models.Endorsement
        ).findAll({
          ...options,
          include: include(post),
          attributes: [...fields, "post_id", "value"],
        });
      case "ratings":
        return (audit ? models.Rating.unscoped() : models.Rating).findAll({
          ...options,
          include: include(post),
          attributes: [...fields, "post_id", "value", "type_index"],
        });
    }
  };
  // Lock parents in the same order as HTTP voting and batch moves. Avoid
  // FOR UPDATE on the group/community joins ahead of the full recount.
  const candidates: ParentKeys[] | undefined =
    locked && collection !== "posts"
      ? (await find(["id"], false)).map((row) => row.get({ plain: true }))
      : undefined;
  if (locked && candidates) {
    if (candidates.length !== locked.ids.length) changedSelection();
    await lockParents(candidates, locked.transaction);
  }
  const rows: FraudItem[] = (await find(details, !!locked)).map((row) =>
    row.get({ plain: true }),
  );
  if (locked) {
    if (rows.length !== locked.ids.length) changedSelection();
    // Both reads are in ID order. Never delete a vote or point reparented
    // to a discussion we did not lock while the selection was waiting.
    if (
      candidates &&
      rows.some((row, index) => !sameParents(row, candidates[index]))
    )
      changedSelection();
    const users = await models.User.findAll({
      where: {
        id: rows.flatMap((row) => (row.user_id == null ? [] : [row.user_id])),
      },
      attributes: ["id", "email"],
      transaction: locked.transaction,
    });
    const byId = new Map(users.map((user) => [user.id, user]));
    for (const row of rows)
      row.User = row.user_id == null ? null : byId.get(row.user_id);
  }
  const key = (row: FraudItem) =>
    [row.post_id ?? row.point_id ?? row.group_id, row.user_agent].join(",");
  return rows.sort((a, b) =>
    key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a.id - b.id,
  );
}

export async function ratingDimensions(rows: FraudItem[]) {
  const ids = new Set<number>();
  for (const item of rows) if (item.Post?.Group) ids.add(item.Post.Group.id);
  if (!ids.size) return new Map<number, number>();
  const groups = await models.Group.findAll({
    where: { id: [...ids] },
    attributes: ["id", "configuration"],
  });
  return new Map(
    groups.map((group) => {
      const custom = group.configuration?.customRatings;
      return [
        group.id,
        custom && typeof custom === "object"
          ? Math.max(1, Object.keys(custom).length)
          : 1,
      ];
    }),
  );
}
