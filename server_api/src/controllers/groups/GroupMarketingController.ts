import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { resultOf } from "../../utils/callback.js";
import { action } from "../shared/action.js";
import { type ApiHandler } from "../../httpTypes.js";

export class GroupMarketingController {
  static readonly startCampaign: ApiHandler = (req, res) => {
    // The legacy route expects a deployment extension. sendCampaign alone
    // accepts an existing id and cannot safely implement create-and-send.
    const campaigns = models.AcCampaign;
    if (
      !("createAndSendCampaign" in campaigns) ||
      typeof campaigns.createAndSendCampaign !== "function"
    ) {
      log.error("Campaign creation is not configured");
      return res.sendStatus(500);
    }
    campaigns.createAndSendCampaign(req.body, (error: unknown) =>
      res.sendStatus(error ? 500 : 200),
    );
  };

  static readonly campaignStatus = action(
    "Group",
    "getCampaignSendStatus",
    async (req, res) => {
      if (!req.user) return res.sendStatus(401);
      const scope = {
        groupId: Number(req.params.groupId),
        userId: req.user.id,
      };
      const job = await resultOf((done) =>
        models.AcCampaign.getSendStatus(req.params.jobId, done, scope),
      );
      if (!job) return res.sendStatus(404);
      res.send(job);
    },
  );
  static readonly campaigns = action(
    "Group",
    "getCampaigns",
    async (req, res) => {
      res.send(
        await models.AcCampaign.findAll({
          include: [
            {
              model: models.AcList,
              required: true,
              attributes: [],
              where: { group_id: req.params.id },
            },
          ],
        }),
      );
    },
  );
}
