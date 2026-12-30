import type { BulkConfig, BulkPost } from "../../models/documents.js";
import { plannedStatus } from "../../services/engine/posts/bulkPlan.js";
import { userError } from "./responses.js";
import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import { type ApiHandler } from "../../httpTypes.js";

function groupByStatus(config: BulkConfig) {
  const groups = config.groups.flatMap((group) => {
    const byStatus = new Map<number, BulkPost[]>();
    for (const post of group.posts) {
      const status = plannedStatus(post);
      if (status === null) continue;
      const items = byStatus.get(status) ?? [];
      items.push({ ...post, newOfficialStatus: status });
      byStatus.set(status, items);
    }
    const statuses = Array.from(byStatus, ([official_status, posts]) => ({
      official_status,
      posts,
    }));
    return statuses.length ? [{ ...group, posts: null, statuses }] : [];
  });
  return { ...config, groups };
}

export class UserActivityController {
  static readonly create: ApiHandler = function (req, res) {
    const workData = {
      body: {
        actor: req.body.actor,
        type: req.body.type,
        object: req.body.object,
        target: req.body.target,
        path_name: req.body.path_name,
        context: req.body.context,
        event_time: req.body.event_time,
        sessionId: req.body.sessionId,
        user_agent: req.body.user_agent,
        userLocale: req.body.userLocale,
        userAutoTranslate: req.body.userAutoTranslate,
        screen_width: req.body.screen_width,
        originalQueryString: req.body.originalQueryString,
        referrer: req.body.referrer,
        url: req.body.url,
        ipAddress: req.clientIp,
        server_timestamp: Date.now(),
      },

      userId: req.user ? req.user.id : null,
      domainId: req.body.domainId
        ? req.body.domainId
        : req.ypDomain
          ? req.ypDomain.id
          : null,
      communityId: req.body.communityId
        ? req.body.communityId
        : req.ypCommunity
          ? req.ypCommunity.id
          : null,
      groupId: req.body.groupId ? req.body.groupId : null,
      postId: req.body.postId
        ? req.body.postId
        : req.body.object && req.body.object.postId
          ? req.body.object.postId.split("/post/")[1]
          : null,
      pointId: req.body.pointId ? req.body.pointId : null,
    };

    queue.add(
      "delayed-job",
      { type: "create-activity-from-app", workData },
      "medium",
    );

    res.sendStatus(200);
  };

  static readonly status: ApiHandler = async (req, res) => {
    try {
      const images = ["CommunityLogoImages", "CommunityHeaderImages"] as const;
      const update = await models.BulkStatusUpdate.scope("forSummary").findByPk(
        req.params.bulkStatusUpdateId,
        {
          order: images.map(
            (as) =>
              [
                models.Community,
                { model: models.Image, as },
                "created_at",
                "asc",
              ] as const,
          ),
          include: [
            {
              model: models.Community,
              required: true,
              attributes: models.Community.defaultAttributesPublic,
              include: images.map((as) => ({
                model: models.Image,
                as,
                attributes: ["id", "formats"] as const,
                required: false,
              })),
            },
            { model: models.User, required: true, attributes: ["id"] },
          ],
        },
      );
      if (!update?.config) return res.sendStatus(404);
      res.send({
        config: groupByStatus(update.config),
        templates: update.templates,
        community: update.Community,
      });
    } catch (error) {
      userError(res, "status update", error);
    }
  };
}
