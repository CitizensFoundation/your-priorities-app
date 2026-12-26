import log from "../../utils/loggerTs.js";
import queue from "../../services/workers/queue.cjs";
import { type ApiHandler } from "../../httpTypes.js";
import get_moderation_itemsModule from "../../services/engine/moderation/get_moderation_items.cjs";
const { getAllModeratedItemsByUser } = get_moderation_itemsModule;
import process_moderation_itemsModule from "../../services/engine/moderation/process_moderation_items.cjs";
const { performSingleModerationAction } = process_moderation_itemsModule;

export class UserModerationController {
  static readonly processOne: ApiHandler = (req, res) => {
    performSingleModerationAction(req, res, {
      userId: req.params.userId,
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
        userId: req.params.userId,
      },
      "critical",
    );
    res.send({});
  };

  static readonly all: ApiHandler = (req, res) => {
    getAllModeratedItemsByUser(
      { userId: req.params.userId, allContent: true },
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
}
