import { clientFields, type ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { getFingerprintDataFromBody } from "../../utils/fingerprint_data.js";
import { completed } from "../../utils/callback.js";
import { addAgentFabricUserToSessionIfNeeded } from "../shared/agentSession.js";
import { voteDelta, voteDirection, voteValue } from "../shared/votes.js";

export class PostEndorsementsController {
  private static change(remove: boolean): ApiHandler {
    return async (req, res) => {
      try {
        if (!remove) await addAgentFabricUserToSessionIfNeeded(req);
        if (!req.user) return res.sendStatus(401);
        const userId = req.user.id;
        const value = remove ? 0 : voteValue(req.body?.value);
        if (value === null) return res.sendStatus(400);
        const result = await models.sequelize.transaction(
          async (transaction) => {
            // Lock the parent as well for a first vote, when no endorsement row exists yet.
            const post = await models.Post.findByPk(req.params.id, {
              attributes: ["id", "group_id"],
              transaction,
              lock: { level: transaction.LOCK.UPDATE, of: models.Post },
              include: [
                {
                  model: models.Group,
                  attributes: ["id", "community_id", "configuration"],
                  include: [
                    {
                      model: models.Community,
                      attributes: ["id", "domain_id"],
                    },
                  ],
                },
              ],
            });
            if (!post) return { status: 404 } as const;
            if (post.Group?.configuration?.canVote !== true)
              return { status: 401 } as const;
            const where = { user_id: userId, post_id: post.id };
            const existing = await models.Endorsement.findOne({
              where,
              transaction,
            });
            if (!existing && remove) return { status: 404 } as const;
            const oldEndorsementValue = voteDirection(existing?.value);
            if (remove && !oldEndorsementValue) return { status: 500 } as const;
            const fields = {
              value,
              status: remove && existing ? existing.status : "active",
              ...(!remove && {
                data: getFingerprintDataFromBody(req.body, "endorsement"),
              }),
            };
            const endorsement = existing
              ? existing.set(fields)
              : models.Endorsement.build({
                  ...where,
                  ...fields,
                  ...clientFields(req),
                });
            await endorsement.save({ transaction });
            const { up, down } = voteDelta(oldEndorsementValue, value);
            if (up || down)
              await post.increment(
                {
                  counter_endorsements_up: up,
                  counter_endorsements_down: down,
                },
                { transaction },
              );
            return { post, endorsement, oldEndorsementValue };
          },
        );
        if (result.status) return res.sendStatus(result.status);
        const { post, endorsement, oldEndorsementValue } = result;
        if (!remove) {
          await completed((done) =>
            models.AcActivity.createActivity(
              {
                type:
                  value > 0
                    ? "activity.post.endorsement.new"
                    : "activity.post.opposition.new",
                userId,
                domainId: post.Group?.Community?.domain_id ?? req.ypDomain.id,
                endorsementId: endorsement.id,
                groupId: post.group_id,
                postId: post.id,
                access: models.AcActivity.ACCESS_PRIVATE,
              },
              done,
            ),
          );
        }
        const groupId = post.group_id;
        if (groupId)
          await completed((done) =>
            models.Group.addUserToGroupIfNeeded(groupId, req, done),
          );
        const group = post.Group;
        const Post = {
          id: post.id,
          group_id: groupId,
          ...(!remove &&
            group && {
              Group: {
                id: group.id,
                community_id: group.community_id,
                Community: group.Community,
              },
            }),
        };
        res.send({
          endorsement: { ...endorsement.toJSON(), Post },
          oldEndorsementValue,
        });
      } catch (error) {
        log.error("Could not change post endorsement", {
          error,
          postId: req.params.id,
        });
        res.sendStatus(500);
      }
    };
  }
  static readonly endorse = PostEndorsementsController.change(false);
  static readonly remove = PostEndorsementsController.change(true);
}
