import { clientFields, type ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { getFingerprintDataFromBody } from "../../utils/fingerprint_data.js";
import { completed } from "../../utils/callback.js";
import { updateContributorMembership } from "../shared/contributionMembership.js";
import { voteDelta, voteDirection, voteValue } from "../shared/votes.js";

export class PointQualityController {
  private static change(remove: boolean): ApiHandler {
    return async (req, res) => {
      if (!req.user) return res.sendStatus(401);
      const userId = req.user.id;
      const value = remove ? 0 : voteValue(req.body?.value);
      if (value === null) return res.sendStatus(400);
      try {
        const result = await models.sequelize.transaction(
          async (transaction) => {
            const point = await models.Point.findByPk(req.params.id, {
              attributes: ["id", "post_id", "group_id"],
              transaction,
              lock: { level: transaction.LOCK.UPDATE, of: models.Point },
              include: [
                {
                  model: models.Post,
                  attributes: ["id", "group_id"],
                  required: false,
                },
              ],
            });
            if (!point) return null;
            const where = { user_id: userId, point_id: point.id };
            const existing = await models.PointQuality.findOne({
              where,
              transaction,
            });
            if (!existing && remove) return null;
            const oldPointQualityValue = voteDirection(existing?.value);
            const fields = {
              value,
              status: remove && existing ? existing.status : "active",
              ...(!remove && {
                data: getFingerprintDataFromBody(req.body, "quality"),
              }),
            };
            const pointQuality = existing
              ? existing.set(fields)
              : models.PointQuality.build({
                  ...where,
                  ...fields,
                  ...clientFields(req),
                });
            await pointQuality.save({ transaction });
            const { up, down } = voteDelta(oldPointQualityValue, value);
            if (up || down)
              await point.increment(
                { counter_quality_up: up, counter_quality_down: down },
                { transaction },
              );
            // The original update response included the point only for an existing vote.
            return {
              point,
              pointQuality,
              oldPointQualityValue,
              includePoint: !!existing && !remove,
            };
          },
        );
        if (!result) return res.sendStatus(404);
        const { point, pointQuality, oldPointQualityValue, includePoint } =
          result;
        if (!remove) {
          const groupId = point.group_id;
          const group = groupId
            ? await models.Group.findByPk(groupId, {
                attributes: ["id"],
                include: [
                  { model: models.Community, attributes: ["id", "domain_id"] },
                ],
              })
            : null;
          await completed((done) =>
            models.AcActivity.createActivity(
              {
                type:
                  value > 0
                    ? "activity.point.helpful.new"
                    : "activity.point.unhelpful.new",
                userId,
                domainId: group?.Community?.domain_id ?? req.ypDomain.id,
                pointQualityId: pointQuality.id,
                groupId,
                postId: point.post_id,
                pointId: point.id,
                access: models.AcActivity.ACCESS_PUBLIC,
              },
              done,
            ),
          );
          if (groupId)
            await updateContributorMembership(req, groupId, point.post_id);
        }
        res.send({
          pointQuality: {
            ...pointQuality.toJSON(),
            ...(includePoint && { Point: point }),
          },
          oldPointQualityValue,
        });
      } catch (error) {
        log.error("Could not change point quality", {
          error,
          pointId: req.params.id,
        });
        res.sendStatus(500);
      }
    };
  }
  static readonly rate = PointQualityController.change(false);
  static readonly remove = PointQualityController.change(true);
}
