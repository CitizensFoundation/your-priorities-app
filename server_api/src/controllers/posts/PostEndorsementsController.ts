import { clientFields, type ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { getFingerprintDataFromBody } from "../../utils/fingerprint_data.js";
import { completed } from "../../utils/callback.js";
import { commitGroupWrite } from "../../utils/groupPostCache.js";
import {
  rejectDestination,
  removePostEndorsement,
  savePostEndorsement,
  type ReviewedPost,
} from "../../utils/savePostContribution.js";
import { addAgentFabricUserToSessionIfNeeded } from "../shared/agentSession.js";
import { voteDirection, voteValue } from "../shared/votes.js";

export class PostEndorsementsController {
  private static change(remove: boolean): ApiHandler {
    return async (req, res) => {
      try {
        if (!remove) await addAgentFabricUserToSessionIfNeeded(req);
        if (!req.user) return res.sendStatus(401);
        const userId = req.user.id;
        const postId = Number(req.params.id);
        const value = remove ? 0 : voteValue(req.body?.value);
        if (value === null) return res.sendStatus(400);
        const groupId = req.authorizedVoteGroupId;
        const reviewed: ReviewedPost | undefined = res.locals.reviewedPost;
        if (reviewed && groupId !== reviewed.group_id)
          return rejectDestination(res, await reviewed.visibleGroup());
        if (!groupId) return res.sendStatus(404);
        const group = await models.Group.findByPk(groupId, {
          attributes: ["id", "community_id", "configuration"],
          include: [
            { model: models.Community, attributes: ["id", "domain_id"] },
          ],
        });
        if (!group) return res.sendStatus(404);
        // Keep the legacy denial for ordinary clients. Reviewed writes use
        // the locked policy to return the specific reason for a conflict.
        if (!reviewed && group.configuration?.canVote !== true)
          return res.sendStatus(401);

        const saved = await commitGroupWrite(req.redisClient, groupId, () =>
          remove
            ? removePostEndorsement(
                models,
                res,
                postId,
                userId,
                req.body?.value,
                groupId,
              )
            : savePostEndorsement(
                models,
                res,
                {
                  user_id: userId,
                  post_id: postId,
                  value,
                  ...clientFields(req),
                  data: getFingerprintDataFromBody(req.body, "endorsement"),
                },
                groupId,
              ),
        );
        if (!saved) {
          if (!res.headersSent) res.sendStatus(404);
          return;
        }
        const { endorsement, oldEndorsementValue } = saved;
        const changed =
          voteDirection(oldEndorsementValue) !==
          voteDirection(endorsement.value);
        if (changed && !remove) {
          await completed((done) =>
            models.AcActivity.createActivity(
              {
                type:
                  value > 0
                    ? "activity.post.endorsement.new"
                    : "activity.post.opposition.new",
                userId,
                domainId: group.Community?.domain_id ?? req.ypDomain.id,
                endorsementId: endorsement.id,
                groupId,
                postId,
                access: models.AcActivity.ACCESS_PRIVATE,
              },
              done,
            ),
          ).catch((error: unknown) =>
            log.error("Could not create activity for saved vote", {
              error,
              postId,
            }),
          );
        }
        if (changed)
          await completed((done) =>
            models.Group.addUserToGroupIfNeeded(groupId, req, done),
          ).catch((error: unknown) =>
            log.error("Could not update membership for saved vote", {
              error,
              postId,
              groupId,
            }),
          );
        const Post = {
          id: postId,
          group_id: groupId,
          ...(!remove && {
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
        if (!res.headersSent) res.sendStatus(500);
      }
    };
  }
  static readonly endorse = PostEndorsementsController.change(false);
  static readonly remove = PostEndorsementsController.change(true);
}
