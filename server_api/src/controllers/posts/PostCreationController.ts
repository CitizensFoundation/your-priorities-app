import { clientFields, type ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import { hasAgentKey } from "../../authorization/access.js";
import { addAgentFabricUserToSessionIfNeeded } from "../shared/agentSession.js";
import { updateContributorMembership } from "../shared/contributionMembership.js";
import { completed } from "../../utils/callback.js";
import { getFingerprintDataFromBody } from "../../utils/fingerprint_data.js";
import queue from "../../services/workers/queue.cjs";
import { sendPostOrError } from "./responses.js";
import { applyPostForm } from "./settings.js";
import { saveIdeaWithAuthorVote } from "../../utils/savePostContribution.js";
import { commitGroupWrite } from "../../utils/groupPostCache.js";

export class PostCreationController {
  static readonly create: ApiHandler = async (req, res) => {
    try {
      await addAgentFabricUserToSessionIfNeeded(req);
      if (!req.user) return res.sendStatus(401);
      const group = await models.Group.findByPk(req.params.groupId, {
        attributes: ["id", "community_id"],
        include: [{ model: models.Community, attributes: ["id", "domain_id"] }],
      });
      if (!group) return res.sendStatus(404);
      const client = {
        user_id: req.user.id,
        ...clientFields(req),
      };
      const post = models.Post.build({
        name: req.body.name,
        description: req.body.description || "",
        ...client,
        group_id: group.id,
        // The final status comes from the group locked for the author vote.
        status: "published",
        counter_endorsements_up: 1,
        content_type: models.Post.CONTENT_IDEA,
      });
      applyPostForm(req, post);
      const endorsement = await commitGroupWrite(
        req.redisClient,
        group.id,
        () =>
          saveIdeaWithAuthorVote(
            models,
            res,
            post,
            {
              ...client,
              data: getFingerprintDataFromBody(req.body, "post"),
            },
            async (transaction) => {
              // A move recount must see either the complete discussion and
              // its counters or none of them. Publish work only after commit.
              await completed((done) =>
                post.setupAfterSave(req, res, done, transaction),
              );
              await completed((done) =>
                post.setupImages(req.body, done, transaction),
              );
              await completed((done) =>
                post.updateAllExternalCounters(
                  req,
                  "up",
                  "counter_posts",
                  done,
                  transaction,
                ),
              );
            },
          ),
      );
      if (!endorsement) return;
      queue.add(
        "process-similarities",
        { type: "update-collection", postId: post.id },
        "low",
      );
      await updateContributorMembership(req, group.id, post.id);
      await completed((done) =>
        models.AcActivity.createActivity(
          {
            type: "activity.post.new",
            userId: post.user_id,
            domainId: group.Community?.domain_id ?? req.ypDomain.id,
            groupId: group.id,
            postId: post.id,
            access: models.AcActivity.ACCESS_PUBLIC,
          },
          done,
        ),
      );
      const skipModerationForAgentFabric =
        !req.query.skipModerationForAgentFabric && hasAgentKey(req);
      if (!skipModerationForAgentFabric)
        queue.add(
          "process-moderation",
          { type: "estimate-post-toxicity", postId: post.id },
          "high",
        );
      queue.add(
        "process-moderation",
        { type: "post-review-and-annotate-images", postId: post.id },
        "medium",
      );
      Object.assign(post.dataValues, { newEndorsement: endorsement });
      res.send(post);
    } catch (error) {
      sendPostOrError(res, null, "create", req.user, error);
    }
  };
}
