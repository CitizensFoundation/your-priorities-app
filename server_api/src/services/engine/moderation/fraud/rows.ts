import type { Transaction } from "sequelize";
import models from "../../../../models/index.cjs";
import type { Collection, FraudItem } from "./types.js";

type LockedSelection = { ids: number[]; transaction: Transaction };

// A community predicate on an optional include only filters the nested object.
// Require each ancestor so a row outside this community never reaches the scan.
export async function fraudRows(
  collection: Collection,
  communityId: number,
  selection?: LockedSelection,
) {
  const group = {
    model: models.Group,
    attributes: ["id"],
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
    model: models.Post,
    attributes: ["id", "name"],
    required: true,
    include: [group],
  };
  const point = {
    model: models.Point,
    attributes: ["id"],
    required: true,
    include: [post],
  };
  const parent =
    collection === "posts"
      ? group
      : collection === "pointQualities"
        ? point
        : post;
  // PostgreSQL cannot lock the nullable side of an outer join. Fetch the optional
  // users separately on deletes and lock every ownership link until commit.
  const include = selection
    ? [parent]
    : [
        { model: models.User, attributes: ["id", "email"], required: false },
        parent,
      ];
  const fields = [
    "id",
    "created_at",
    "user_id",
    "user_agent",
    "ip_address",
    "data",
  ];
  const options = {
    include,
    ...(selection && {
      where: { id: selection.ids },
      transaction: selection.transaction,
      lock: true,
      order: [["id", "asc"]] as [string, "asc"][],
    }),
  };
  const find = async () => {
    switch (collection) {
      case "posts":
        return models.Post.findAll({
          ...options,
          attributes: [...fields, "group_id", "name"],
        });
      case "points":
        return models.Point.findAll({
          ...options,
          attributes: [...fields, "post_id"],
        });
      case "pointQualities":
        return models.PointQuality.findAll({
          ...options,
          attributes: [...fields, "point_id", "value"],
        });
      case "endorsements":
        return models.Endorsement.findAll({
          ...options,
          attributes: [...fields, "post_id", "value"],
        });
      case "ratings":
        return models.Rating.findAll({
          ...options,
          attributes: [...fields, "post_id", "value", "type_index"],
        });
    }
  };
  const rows: FraudItem[] = (await find()).map((row) =>
    row.get({ plain: true }),
  );
  if (selection) {
    if (rows.length !== selection.ids.length)
      throw new Error(
        "Fraud selection does not belong to this community or has changed",
      );
    const users = await models.User.findAll({
      where: {
        id: rows.flatMap((row) => (row.user_id == null ? [] : [row.user_id])),
      },
      attributes: ["id", "email"],
      transaction: selection.transaction,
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
