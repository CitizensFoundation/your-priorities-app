import { Op } from "sequelize";
import type { ModelRegistry } from "./types.js";
import type { Done } from "./methods.js";

export interface WithAuthor {
  User?: { id: number; dataValues: object } | null;
}

/** Load logos in the same order for post, point and activity authors. */
export async function loadAuthorOrganizations(
  models: ModelRegistry,
  records: WithAuthor[],
  done: Done,
) {
  const authors = records.flatMap(({ User }) => (User ? [User] : []));
  if (!authors.length) return done();
  try {
    const users = await models.User.findAll({
      attributes: ["id", "created_at"],
      where: { id: { [Op.in]: [...new Set(authors.map((user) => user.id))] } },
      include: [
        {
          model: models.Organization,
          as: "OrganizationUsers",
          required: true,
          attributes: ["id", "name"],
          include: [
            {
              model: models.Image,
              as: "OrgLogoImgs",
              attributes: ["id", "formats"],
              required: false,
            },
          ],
        },
      ],
      order: [
        [
          { model: models.Organization, as: "OrganizationUsers" },
          { model: models.Image, as: "OrgLogoImgs" },
          "created_at",
          "asc",
        ],
      ],
    });
    const byId = new Map(
      users.map((user) => [user.id, user.OrganizationUsers]),
    );
    for (const user of authors) {
      const organizations = byId.get(user.id);
      if (organizations) {
        Object.assign(user, { OrganizationUsers: organizations });
        Object.assign(user.dataValues, { OrganizationUsers: organizations });
      }
    }
  } catch (error) {
    return done(error);
  }
  done();
}
