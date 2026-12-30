import { removePost } from "../../services/engine/content/removeItem.js";
import models from "../../models/index.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import queue from "../../services/workers/queue.cjs";
import { anonymousSystemUser } from "../../services/utils/get_anonymous_system_user.js";
import { sendPostOrError } from "./responses.js";

export class PostRemovalController {
  private static cleanUp(
    action: "remove" | "delete" | "anonymize",
  ): ApiHandler {
    return async (req, res) => {
      if (!req.user) return res.sendStatus(401);
      try {
        const post =
          action === "remove"
            ? await removePost(req.params.id)
            : await models.Post.findByPk(req.params.id);
        if (!post) return res.sendStatus(404);
        const target = {
          postName: post.name,
          postId: post.id,
          includePoints: true,
          userId: req.user.id,
        };
        if (action === "anonymize") {
          const anonymous = await anonymousSystemUser();
          await post.update({ user_id: anonymous.id, ip_address: "127.0.0.1" });
          queue.add(
            "process-anonymization",
            {
              type: "anonymize-post-content",
              ...target,
              useNotification: true,
            },
            "high",
          );
        } else {
          if (action === "remove") {
            queue.add(
              "process-similarities",
              { type: "update-collection", postId: post.id },
              "low",
            );
          }
          queue.add(
            "process-deletion",
            {
              type: "delete-post-content",
              ...target,
              ...(action === "delete" && {
                useNotification: true,
                resetCounters: true,
              }),
            },
            "critical",
          );
        }
        res.sendStatus(200);
      } catch (error) {
        sendPostOrError(res, null, action, req.user, error);
      }
    };
  }
  static readonly remove = PostRemovalController.cleanUp("remove");
  static readonly deleteContent = PostRemovalController.cleanUp("delete");
  static readonly anonymizeContent = PostRemovalController.cleanUp("anonymize");
}
