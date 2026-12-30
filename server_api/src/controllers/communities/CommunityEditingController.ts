import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import { copyCommunityOnlyGroups } from "../../utils/copy_utils.js";
import { completed } from "../../utils/callback.js";
import { sendCommunityOrError } from "./responses.js";
import { saveCommunity, updateIndex } from "./creation.js";

export class CommunityEditingController {
  static readonly create = saveCommunity(true);
  static readonly update = saveCommunity(false);

  private static cleanUp(
    action: "remove" | "delete" | "anonymize",
  ): ApiHandler {
    return async (req, res) => {
      if (!req.user) return res.sendStatus(401);
      try {
        const community = await models.Community.findByPk(req.params.id);
        if (!community) return res.sendStatus(404);
        const target = {
          communityName: community.name,
          communityId: community.id,
          userId: req.user.id,
        };
        if (action === "remove") {
          await community.update({ deleted: true });
          updateIndex(community.id);
          queue.add(
            "process-deletion",
            { type: "delete-community-content", ...target },
            "high",
          );
          await completed((done) =>
            community.updateAllExternalCounters(
              req,
              "down",
              "counter_communities",
              done,
            ),
          );
        } else if (action === "delete") {
          queue.add(
            "process-deletion",
            {
              type: "delete-community-content",
              ...target,
              useNotification: true,
              resetCounters: true,
            },
            "critical",
          );
        } else {
          const delay = 7 * 24 * 60 * 60 * 1000;
          queue.add(
            "process-anonymization",
            { type: "notify-community-users", ...target, delayMs: delay },
            "high",
          );
          queue.add(
            "process-anonymization",
            {
              type: "anonymize-community-content",
              ...target,
              useNotification: true,
              resetCounters: true,
            },
            "high",
            { delay },
          );
        }
        res.sendStatus(200);
      } catch (error) {
        sendCommunityOrError(res, null, action, req.user, error);
      }
    };
  }
  static readonly remove = CommunityEditingController.cleanUp("remove");
  static readonly deleteContent = CommunityEditingController.cleanUp("delete");
  static readonly anonymizeContent =
    CommunityEditingController.cleanUp("anonymize");

  static readonly clone: ApiHandler = async (req, res) => {
    try {
      const community = await models.Community.findByPk(req.params.id, {
        attributes: ["id", "domain_id"],
      });
      if (!community?.domain_id) return res.sendStatus(404);
      const copy = await copyCommunityOnlyGroups(
        community.id,
        community.domain_id,
      );
      res.send({ id: copy.id });
    } catch (error) {
      sendCommunityOrError(res, null, "clone", req.user, error);
    }
  };
}
