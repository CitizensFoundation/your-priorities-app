import models from "../../models/index.cjs";
export type Role = "Users" | "Admins" | "Promoters";

function memberships(role: Role, named: boolean) {
  const domain = { model: models.Domain, attributes: [], required: true };
  const through = { attributes: [] };
  const common = named
    ? ([
        "id",
        "name",
        "updated_at",
        ...(role === "Users" ? ["counter_users" as const] : []),
      ] as const)
    : (["id"] as const);
  const main = [
    {
      association: `Community${role}` as const,
      attributes: common,
      ...(!(named && role === "Users") && { through }),
      include: [domain],
    },
    {
      association: `Group${role}` as const,
      attributes: named ? ([...common, "configuration"] as const) : common,
      through,
      ...(named && {
        where: { configuration: { actAsLinkToCommunityId: null } },
      }),
      include: [
        {
          model: models.Community,
          attributes: named
            ? (["id", "name", "domain_id", "updated_at"] as const)
            : [],
          required: true,
          include: [domain],
        },
      ],
    },
  ];
  if (role === "Promoters") return main;
  const details = role === "Admins" && named;
  return [
    { association: `Domain${role}` as const, attributes: common, through },
    ...main,
    {
      association: `Organization${role}` as const,
      attributes: details
        ? ([
            "id",
            "name",
            "description",
            "website",
            "access",
            "updated_at",
          ] as const)
        : named || role === "Admins"
          ? (["id", "name"] as const)
          : (["id"] as const),
      ...(!details && { through }),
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
  const result = await Promise.all(
    memberships(role, named).map(async (membership) => {
      const { association: as, attributes } = membership;
      const user = await models.User.findByPk(userId, {
        attributes: ["id"],
        order: attributes.some((key) => key === "updated_at")
          ? [[models.User.associations[as], "updated_at", "desc"]]
          : [],
        include: [{ ...membership, required: false }],
        rejectOnEmpty: true,
      });
      const rows = user[as] ?? [];
      const limited =
        named &&
        role === "Admins" &&
        (as === "CommunityAdmins" || as === "GroupAdmins");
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
