import type { Transaction } from "sequelize";
import models from "../../models/index.cjs";
import { hasPendingBulkDispatches } from "../../models/bulk_status_update.js";
import type { BulkConfig } from "../../models/documents.js";
import type { YpRequest } from "../../httpTypes.js";
import { resultOf } from "../../utils/callback.js";
import queue from "../../services/workers/queue.cjs";
import { action } from "../shared/action.js";

function findInCommunity(req: YpRequest, transaction?: Transaction) {
  return models.BulkStatusUpdate.findOne({
    where: { id: req.params.id, community_id: req.params.communityId },
    transaction,
    lock: transaction?.LOCK.UPDATE,
  });
}

function changeInCommunity(operation: "updateConfig" | "delete") {
  return action("BulkStatusUpdate", operation, async (req, res) => {
    const result = await models.sequelize.transaction(async (transaction) => {
      const update = await findInCommunity(req, transaction);
      if (!update) return 404;
      // Delivery and the summary both read the applied configuration.
      if (
        (operation === "updateConfig" && update.sent_at) ||
        (await hasPendingBulkDispatches(models, update.id, transaction))
      )
        return 409;
      if (operation === "delete") {
        await update.update({ deleted: true }, { transaction });
        return 200;
      }
      const { configName, configValue } = req.body;
      if (configName === "templates") update.templates = configValue;
      else if (configName === "config") update.config = configValue;
      else return 400;
      return update.save({ transaction });
    });
    if (typeof result === "number") res.sendStatus(result);
    else res.send(result);
  });
}

export class BulkStatusUpdateController {
  static readonly list = action(
    "BulkStatusUpdate",
    "list",
    async (req, res) => {
      res.send(
        await models.BulkStatusUpdate.findAll({
          where: { community_id: req.params.communityId },
          include: [{ model: models.Community }],
        }),
      );
    },
  );

  static readonly create = action(
    "BulkStatusUpdate",
    "create",
    async (req, res) => {
      if (!req.user) return res.sendStatus(401);
      const update = models.BulkStatusUpdate.build({
        name: req.body.name,
        community_id: Number(req.params.communityId),
        user_id: req.user.id,
        templates: [],
      });
      const config = await resultOf<BulkConfig>((done) =>
        update.initializeConfig(
          req.body.emailHeader,
          req.body.emailFooter,
          done,
        ),
      );
      if (!config) return res.sendStatus(500);
      update.config = config;
      res.send(await update.save());
    },
  );

  static readonly perform = action(
    "BulkStatusUpdate",
    "perform",
    async (req, res) => {
      const update = await findInCommunity(req);
      if (!update) return res.sendStatus(404);
      // Preserve the existing routing. Changing queues here could trigger a
      // bulk delivery that the previous worker never performed.
      queue.add(
        "process-notification-delivery",
        { bulkStatusUpdateId: update.id },
        "high",
      );
      res.sendStatus(202);
    },
  );

  static readonly rename = action(
    "BulkStatusUpdate",
    "rename",
    async (req, res) => {
      const update = await models.BulkStatusUpdate.findByPk(req.params.id);
      if (!update) return res.sendStatus(404);
      res.send(await update.update({ name: req.body.name }));
    },
  );

  static readonly sendTest = action(
    "BulkStatusUpdate",
    "sendTest",
    async (req, res) => {
      const update = await models.BulkStatusUpdate.findByPk(req.params.id);
      if (!update) return res.sendStatus(404);
      // The historical preview does not dispatch an email.
      res.send(update);
    },
  );

  static readonly updateConfig = changeInCommunity("updateConfig");
  static readonly remove = changeInCommunity("delete");
}
