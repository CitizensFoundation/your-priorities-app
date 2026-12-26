import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import { type ApiHandler, userSummary } from "../../httpTypes.js";
import { Op, literal } from "sequelize";

export class GroupTemplatesController {
  static readonly list: ApiHandler = async (req, res) => {
    try {
      if (!req.user) return res.sendStatus(401);
      const userId = req.user.id;
      const domainId = req.params.domainId;

      const templateGroups = await models.Group.findAll({
        where: {
          [Op.and]: [
            { "configuration.useAsTemplate": true },
            {
              [Op.or]: [
                // public templates
                { access: models.Group.ACCESS_PUBLIC },
                // templates where user is an admin
                literal(`"GroupAdmins"."id" IS NOT NULL`),
              ],
            },
          ],
        },
        include: [
          {
            model: models.User,
            as: "GroupAdmins",
            attributes: [],
            through: { attributes: [] },
            where: { id: userId },
            required: false,
          },
          {
            model: models.Community,
            as: "Community",
            attributes: ["id", "name"],
            required: true,
            include: [
              {
                model: models.Domain,
                attributes: ["id", "name"],
                required: true,
                where: { id: domainId },
              },
            ],
          },
        ],
        attributes: ["id", "name"],
        order: [["name", "ASC"]],
      });

      res.send(templateGroups || []);
    } catch (error) {
      log.error("Could not get template groups", {
        err: error,
        context: "getTemplates",
        user: toJson(userSummary(req.user)),
      });
      res.sendStatus(500);
    }
  };
}
