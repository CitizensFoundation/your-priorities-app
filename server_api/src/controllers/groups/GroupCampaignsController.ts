import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import { type ApiHandler, userSummary } from "../../httpTypes.js";

export class GroupCampaignsController {
  static readonly list: ApiHandler = async (req, res) => {
    try {
      const campaigns = await models.Campaign.findAll({
        where: {
          group_id: req.params.groupId,
        },
        order: [["created_at", "desc"]],
        attributes: ["id", "configuration"],
      });
      res.send(campaigns);
    } catch (error) {
      log.error("Could not get campaigns", {
        err: error,
        context: "get_campaigns",
        user: toJson(userSummary(req.user)),
      });
      res.sendStatus(500);
    }
  };

  static readonly create: ApiHandler = async (req, res) => {
    try {
      if (!req.user) return res.sendStatus(401);
      const campaign = models.Campaign.build({
        group_id: Number(req.params.groupId),
        configuration: req.body.configuration,
        user_id: req.user.id,
      });

      await campaign.save();
      //TODO: Toxicity check

      res.send(campaign);
    } catch (error) {
      log.error("Could not create_campaign campaigns", {
        err: error,
        context: "create_campaign",
        user: toJson(userSummary(req.user)),
      });
      res.sendStatus(500);
    }
  };

  static readonly update: ApiHandler = async (req, res) => {
    try {
      const campaign = await models.Campaign.findOne({
        where: {
          id: req.params.campaignId,
          group_id: req.params.groupId,
        },
        attributes: ["id", "configuration"],
      });

      if (!campaign) return res.sendStatus(404);
      campaign.configuration = req.body.configuration;

      await campaign.save();
      //TODO: Toxicity check

      res.send(campaign);
    } catch (error) {
      log.error("Could not create_campaign campaigns", {
        err: error,
        context: "create_campaign",
        user: toJson(userSummary(req.user)),
      });
      res.sendStatus(500);
    }
  };

  static readonly remove: ApiHandler = async (req, res) => {
    try {
      const campaign = await models.Campaign.findOne({
        where: {
          id: req.params.campaignId,
          group_id: req.params.groupId,
        },
        attributes: ["id"],
      });

      if (!campaign) return res.sendStatus(404);
      campaign.deleted = true;
      await campaign.save();
      res.sendStatus(200);
    } catch (error) {
      log.error("Could not delete_campaign campaigns", {
        err: error,
        context: "delete_campaign",
        user: toJson(userSummary(req.user)),
      });
      res.sendStatus(500);
    }
  };
}
