import type { ApiHandler, YpRequest } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import type { CollectionType } from "../../utils/ai_image_generation_guard.js";

export class CollectionCampaigns {
  constructor(private readonly scope: CollectionType | "post") {}
  private target(req: YpRequest) {
    return { [this.scope + "_id"]: Number(req.params[this.scope + "Id"]) };
  }
  readonly list: ApiHandler = async (req, res) => {
    try {
      const campaigns = await models.Campaign.findAll({
        where: {
          ...this.target(req),
          ...(this.scope !== "group" && { active: true }),
        },
        order: [["created_at", "desc"]],
        attributes: ["id", "configuration"],
      });
      res.send(campaigns);
    } catch (error) {
      log.error("Could not get campaigns", { error, userId: req.user?.id });
      res.sendStatus(500);
    }
  };
  readonly create: ApiHandler = async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    try {
      const campaign = await models.Campaign.create({
        ...this.target(req),
        configuration: req.body.configuration,
        user_id: req.user.id,
      });
      res.send(campaign);
    } catch (error) {
      log.error("Could not create campaign", { error, userId: req.user.id });
      res.sendStatus(500);
    }
  };
  readonly update: ApiHandler = async (req, res) => {
    try {
      const campaign = await models.Campaign.findOne({
        where: { ...this.target(req), id: req.params.campaignId },
        attributes: ["id", "configuration"],
      });
      if (!campaign) return res.sendStatus(404);
      await campaign.update({ configuration: req.body.configuration });
      res.send(campaign);
    } catch (error) {
      log.error("Could not update campaign", { error, userId: req.user?.id });
      res.sendStatus(500);
    }
  };
  readonly remove: ApiHandler = async (req, res) => {
    try {
      const campaign = await models.Campaign.findOne({
        where: { ...this.target(req), id: req.params.campaignId },
        attributes: ["id"],
      });
      if (!campaign) return res.sendStatus(404);
      await campaign.update({ deleted: true });
      res.sendStatus(200);
    } catch (error) {
      log.error("Could not remove campaign", { error, userId: req.user?.id });
      res.sendStatus(500);
    }
  };
}
