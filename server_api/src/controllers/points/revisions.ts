import { clientFields, type YpRequest } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import type { Point } from "../../models/instances.js";
import { completed } from "../../utils/callback.js";
import type { Transaction } from "sequelize";

export function addRevision(
  req: YpRequest,
  point: Pick<Point, "status" | "value" | "id">,
  content: string,
  transaction?: Transaction,
) {
  if (!req.user) throw new Error("A revision needs an author");
  return models.PointRevision.create(
    {
      content,
      user_id: req.user.id,
      status: point.status,
      value: point.value,
      point_id: point.id,
      ...clientFields(req),
    },
    { transaction },
  );
}

export async function recordPointActivity(
  req: YpRequest,
  point: Point,
  type: "activity.point.new" | "activity.point.edited",
) {
  const group = point.group_id
    ? await models.Group.findByPk(point.group_id, {
        attributes: ["id", "community_id"],
        include: [{ model: models.Community, attributes: ["id", "domain_id"] }],
      })
    : null;
  await completed((done) =>
    models.AcActivity.createActivity(
      {
        type,
        userId: point.user_id,
        domainId: group?.Community?.domain_id ?? req.ypDomain.id,
        groupId: point.group_id,
        postId: point.post_id,
        pointId: point.id,
        access: models.AcActivity.ACCESS_PUBLIC,
      },
      done,
    ),
  );
}
