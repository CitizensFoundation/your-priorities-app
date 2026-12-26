import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import queue from "../../services/workers/queue.cjs";
import { type ApiHandler } from "../../httpTypes.js";
import get_moderation_itemsModule from "../../services/engine/moderation/get_moderation_items.cjs";
const { getAllModeratedItemsByGroup, countAllModeratedItemsByGroup } =
  get_moderation_itemsModule;
import process_moderation_itemsModule from "../../services/engine/moderation/process_moderation_items.cjs";
const { performSingleModerationAction } = process_moderation_itemsModule;

export class GroupModerationController {
  static readonly processOne: ApiHandler = (req, res) => {
    performSingleModerationAction(req, res, {
      groupId: req.params.groupId,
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
        groupId: req.params.groupId,
      },
      "critical",
    );
    res.send({});
  };

  static readonly flagged: ApiHandler = (req, res) => {
    getAllModeratedItemsByGroup(
      { groupId: req.params.groupId },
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
    getAllModeratedItemsByGroup(
      { groupId: req.params.groupId, allContent: true },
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
    countAllModeratedItemsByGroup(
      { groupId: req.params.groupId },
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

  static readonly adminComment: ApiHandler = async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    const content = req.body.content || "";
    try {
      const point = await models.Point.findByPk(req.params.pointId, {
        attributes: ["id", "public_data"],
      });
      if (!point) return res.sendStatus(404);
      const admin_comment = {
        text: content,
        userId: req.user.id,
        userName: req.user.name,
        createdAt: new Date(),
      };
      await point.update({
        public_data: { ...point.public_data, admin_comment },
      });
      res.send({ content });
    } catch (error) {
      log.error("Error adminComment", { error });
      res.sendStatus(500);
    }
  };
}
