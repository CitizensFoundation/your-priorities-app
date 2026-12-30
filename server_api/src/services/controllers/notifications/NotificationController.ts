import { Op } from "sequelize";
import models from "../../../models/index.cjs";
import { action } from "../../../controllers/shared/action.js";
import { notificationPage, unviewed } from "./page.js";

export class NotificationController {
  static readonly list = action("Notifications", "list", async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    res.send(await notificationPage(models, req.user.id, req.query));
  });

  static readonly markAll = action(
    "Notifications",
    "mark all viewed",
    async (req, res) => {
      if (!req.user) return res.sendStatus(401);
      await models.AcNotification.update(
        { viewed: true },
        { where: { user_id: req.user.id }, silent: true },
      );
      res.sendStatus(200);
    },
  );

  static readonly markIds = action(
    "Notifications",
    "mark viewed",
    async (req, res) => {
      if (!req.user) return res.sendStatus(401);
      const { viewedIds } = req.body;
      if (!Array.isArray(viewedIds)) return res.sendStatus(400);
      await models.AcNotification.update(
        { viewed: true },
        {
          where: { user_id: req.user.id, id: { [Op.in]: viewedIds } },
          silent: true,
        },
      );
      res.send({
        viewedIds,
        unViewedCount: await unviewed(models, req.user.id),
      });
    },
  );
}
