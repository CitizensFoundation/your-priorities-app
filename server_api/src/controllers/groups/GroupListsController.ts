import models from "../../models/index.cjs";
import { completed, resultOf } from "../../utils/callback.js";
import { action } from "../shared/action.js";

export class GroupListsController {
  static readonly list = action("Group", "getList", async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    const actorId = req.user.id;
    res.send(
      await resultOf((done) =>
        models.AcList.getList(req.params.id, done, actorId),
      ),
    );
  });
  static readonly addUsers = action(
    "Group",
    "addListUsers",
    async (req, res) => {
      const list = await models.AcList.findOne({
        attributes: ["id"],
        where: { id: req.params.listId, group_id: req.params.id },
      });
      if (!list) return res.sendStatus(404);
      if (!Array.isArray(req.body?.listUsersEntries))
        return res.sendStatus(400);
      await completed((done) =>
        models.AcList.addListUsers(list.id, req.body, done),
      );
      res.end();
    },
  );
  static readonly listUsers = action(
    "Group",
    "getListUsers",
    async (req, res) => {
      res.send(
        await models.AcListUser.findAll({
          include: [
            {
              model: models.AcList,
              required: true,
              attributes: [],
              where: { group_id: req.params.id },
            },
          ],
          where: { ac_list_id: req.params.listId },
        }),
      );
    },
  );
}
