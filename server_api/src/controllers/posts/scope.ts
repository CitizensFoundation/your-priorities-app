import models from "../../models/index.cjs";
import type { DbId } from "../../models/methods.js";
export function loadPostWithScope(id: DbId) {
  return models.Post.findByPk(id, {
    include: [
      {
        model: models.Group,
        required: true,
        attributes: ["id"],
        include: [
          {
            model: models.Community,
            required: true,
            attributes: ["id"],
            include: [
              { model: models.Domain, required: true, attributes: ["id"] },
            ],
          },
        ],
      },
    ],
  });
}
