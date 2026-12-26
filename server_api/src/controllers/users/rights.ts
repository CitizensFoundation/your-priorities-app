import models from "../../models/index.cjs";
import type { IncludeOptions } from "sequelize";
import type { User } from "../../models/instances.js";

type Collection = "Community" | "Group" | "Domain" | "Organization";
export type Role = "Users" | "Admins" | "Promoters";
type Alias = Extract<keyof User, `${Collection}${Role}`>;

function fields(collection: Collection, role: Role, named: boolean) {
  if (collection === "Organization") {
    if (role === "Admins" && named)
      return ["id", "name", "description", "website", "access", "updated_at"];
    return named || role === "Admins" ? ["id", "name"] : ["id"];
  }
  if (!named) return ["id"];
  return [
    "id",
    "name",
    "updated_at",
    ...(role === "Users" ? ["counter_users"] : []),
    ...(collection === "Group" ? ["configuration"] : []),
  ];
}

function ancestors(collection: Collection, named: boolean): IncludeOptions[] {
  const domain = { model: models.Domain, attributes: [], required: true };
  if (collection === "Community") return [domain];
  if (collection !== "Group") return [];
  return [
    {
      model: models.Community,
      attributes: named ? ["id", "name", "domain_id", "updated_at"] : [],
      required: true,
      include: [domain],
    },
  ];
}

// Query each many-to-many association separately to avoid a Cartesian product
// for people who belong to hundreds of groups and communities.
export async function loadRights(
  userId: number,
  role: Role,
  named: boolean,
  all: boolean,
) {
  const collections: Collection[] =
    role === "Promoters"
      ? ["Community", "Group"]
      : ["Domain", "Community", "Group", "Organization"];
  const result = await Promise.all(
    collections.map(async (collection) => {
      const as = (collection + role) as Alias;
      const attributes = fields(collection, role, named);
      const association = models.User.associations[as];
      const includeThrough =
        named &&
        ((collection === "Organization" && role === "Admins") ||
          (collection === "Community" && role === "Users"));
      const user = await models.User.findByPk(userId, {
        attributes: ["id"],
        order: attributes.includes("updated_at")
          ? [[association, "updated_at", "desc"]]
          : [],
        include: [
          {
            association,
            attributes,
            required: false,
            ...(!includeThrough && { through: { attributes: [] } }),
            ...(named &&
              collection === "Group" && {
                where: { configuration: { actAsLinkToCommunityId: null } },
              }),
            include: ancestors(collection, named),
          },
        ],
        rejectOnEmpty: true,
      });
      const rows = user[as] ?? [];
      const limited =
        named &&
        role === "Admins" &&
        (collection === "Community" || collection === "Group");
      return [
        as,
        limited ? rows.slice(0, all ? 1_000_000 : 500) : rows,
      ] as const;
    }),
  );
  return role === "Users" || result.some(([, rows]) => rows.length)
    ? Object.fromEntries(result)
    : "0";
}
