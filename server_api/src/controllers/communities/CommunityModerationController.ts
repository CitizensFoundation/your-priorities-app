import log from "../../utils/loggerTs.js";
import queue from "../../services/workers/queue.cjs";
import { type ApiHandler } from "../../httpTypes.js";
import get_moderation_itemsModule from "../../services/engine/moderation/get_moderation_items.cjs";
const { getAllModeratedItemsByCommunity, countAllModeratedItemsByCommunity } =
  get_moderation_itemsModule;
import process_moderation_itemsModule from "../../services/engine/moderation/process_moderation_items.cjs";
const { performSingleModerationAction } = process_moderation_itemsModule;

export class CommunityModerationController {
  static readonly processOne: ApiHandler = (req, res) => {
    performSingleModerationAction(req, res, {
      communityId: req.params.communityId,
      itemId: req.params.itemId,
      itemType: req.params.itemType,
      actionType: req.params.actionType,
    });
  };

  static readonly processMany: ApiHandler = (req, res) => {
    queue.add(
      "process-moderation",
      {
        type: "perform-many-moderation-actions",
        items: req.body.items,
        actionType: req.params.actionType,
        communityId: req.params.communityId,
      },
      "critical",
    );
    res.send({});
  };

  static readonly flagged: ApiHandler = (req, res) => {
    getAllModeratedItemsByCommunity(
      { communityId: req.params.communityId },
      (error: unknown, items: unknown) => {
        if (error) {
          log.error("Error getting items for moderation", { error });
          res.sendStatus(500);
        } else {
          res.send(items);
        }
      },
    );
  };

  static readonly all: ApiHandler = (req, res) => {
    getAllModeratedItemsByCommunity(
      { communityId: req.params.communityId, allContent: true },
      (error: unknown, items: unknown) => {
        if (error) {
          log.error("Error getting items for moderation", { error });
          res.sendStatus(500);
        } else {
          res.send(items);
        }
      },
    );
  };

  static readonly count: ApiHandler = (req, res) => {
    countAllModeratedItemsByCommunity(
      { communityId: req.params.communityId },
      (error: unknown, count: unknown) => {
        if (error) {
          log.error("Error getting items for moderation", { error });
          res.sendStatus(500);
        } else {
          res.send({ count });
        }
      },
    );
  };
}
