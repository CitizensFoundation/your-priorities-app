import { ModerationActions } from "../shared/ModerationActions.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import type { ApiHandler } from "../../httpTypes.js";
class GroupModeration extends ModerationActions {
  readonly adminComment: ApiHandler = async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    const content = req.body.content || "";
    try {
      const point = await models.Point.findOne({
        where: { id: req.params.pointId, group_id: req.params.id },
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

export const GroupModerationController = new GroupModeration("groupId");
