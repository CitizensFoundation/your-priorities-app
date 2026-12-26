import models from "../../models/index.cjs";
import type { BulkConfig } from "../../models/documents.js";
import type { YpRequest } from "../../httpTypes.js";
import { resultOf } from "../../utils/callback.js";
import queue from "../../services/workers/queue.cjs";
import { action } from "../shared/action.js";

function findInCommunity(req: YpRequest) {
  return models.BulkStatusUpdate.findOne({
    where: { id: req.params.id, community_id: req.params.communityId },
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

  static readonly updateConfig = action(
    "BulkStatusUpdate",
    "updateConfig",
    async (req, res) => {
      const update = await findInCommunity(req);
      if (!update) return res.sendStatus(404);
      const { configName, configValue } = req.body;
      if (configName === "templates") update.templates = configValue;
      else if (configName === "config") update.config = configValue;
      else return res.sendStatus(400);
      res.send(await update.save());
    },
  );

  static readonly remove = action(
    "BulkStatusUpdate",
    "delete",
    async (req, res) => {
      const update = await findInCommunity(req);
      if (!update) return res.sendStatus(404);
      await update.update({ deleted: true });
      res.sendStatus(200);
    },
  );
}
