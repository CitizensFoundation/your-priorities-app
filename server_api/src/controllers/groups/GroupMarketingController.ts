import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import request from "../../utils/requestCompat.js";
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

  static readonly campaignStatus: ApiHandler = function (req, res) {
    models.AcCampaign.getSendStatus(req.params.jobId, (error, results) => {
      if (error) {
        log.error("Group createCampaign error", {
          context: "getCampaignSendStatus",
          error,
        });
        res.sendStatus(500);
      } else {
        log.info("Group getCampaignSendStatus completed", {
          context: "getCampaignSendStatus",
        });
        res.send(results);
      }
    });
  };

  static readonly campaigns: ApiHandler = (req, res) => {
    models.AcCampaign.findAll({
      include: [
        {
          model: models.AcList,
          required: true,
          attributes: [],
          where: { group_id: req.params.id },
        },
      ],
    })
      .then((campaigns) => {
        res.send(campaigns);
      })
      .catch((error) => {
        log.info("Group createCampaign error", {
          context: "createCampaign",
          params: req.body,
          error,
        });
        res.sendStatus(500);
      });
  };

  static readonly list: ApiHandler = (req, res) => {
    models.AcList.getList(req.params.id, (error, results) => {
      if (error) {
        log.error("Group getList error", { context: "getList", error });
        res.sendStatus(500);
      } else {
        log.info("Group getList completed", { context: "getList" });
        res.send(results);
      }
    });
  };

  static readonly addUsers: ApiHandler = (req, res) => {
    models.AcList.addListUsers(
      req.params.listId,
      req.body,
      (error, results) => {
        if (error) {
          log.error("Group addListUsers error", {
            context: "addListUsers",
            error,
          });
          res.sendStatus(500);
        } else {
          log.info("Group addListUsers completed", { context: "addListUsers" });
          res.send(results);
        }
      },
    );
  };

  static readonly listUsers: ApiHandler = (req, res) => {
    models.AcListUser.findAll({
      include: [
        {
          model: models.AcList,
          required: true,
          attributes: [],
          where: { group_id: req.params.id },
        },
      ],
      where: {
        ac_list_id: req.params.listId,
      },
    })
      .then((listUsers) => {
        res.send(listUsers);
      })
      .catch((error) => {
        log.error("Group getListUsers error", {
          context: "createCampaign",
          error,
        });
        res.sendStatus(500);
      });
  };

  static readonly trackOpen: ApiHandler = (req, res) => {
    if (
      req.body &&
      req.body.originalQueryParameters &&
      req.body.originalQueryParameters.yu
    ) {
      models.AcCampaign.updateCampaignAndUser(
        req.body.originalQueryParameters,
        "openCount",
        (error) => {
          if (error) {
            log.error("Group marketingTracking error", {
              context: "marketingTracking",
              params: req.body,
              error,
            });
            res.sendStatus(500);
          } else {
            log.info("Group marketingTracking marketing completed", {
              context: "marketingTracking",
              params: req.body,
            });
            res.sendStatus(200);
          }
        },
      );
    } else {
      log.warn("Group marketingTracking no tracking parameters");
      res.sendStatus(200);
    }
  };

  static readonly trackGoal: ApiHandler = (req, res) => {
    if (
      req.body &&
      req.body.originalQueryParameters &&
      req.body.originalQueryParameters.yu
    ) {
      models.AcCampaign.updateCampaignAndUser(
        req.body.originalQueryParameters,
        "completeCount",
        (error) => {
          if (error) {
            log.error("Group triggerTrackingGoal error", {
              context: "marketingTracking",
              params: req.body,
              error,
            });
            res.sendStatus(500);
          } else {
            log.info("Group triggerTrackingGoal marketing completed", {
              context: "triggerTrackingGoal",
              params: req.body,
            });
            res.sendStatus(200);
          }
        },
      );
    } else {
      models.Group.findOne({
        where: {
          id: req.params.id,
        },
        attributes: ["id", "configuration"],
      })
        .then(function (group) {
          if (
            group &&
            group.configuration &&
            group.configuration.externalGoalTriggerUrl
          ) {
            log.info("Group triggerTrackingGoal starting", {
              context: "triggerTrackingGoal",
              params: req.body,
              group,
            });
            const options = {
              url: group.configuration.externalGoalTriggerUrl,
              qs: req.body,
            };
            request.get(options, (response, message) => {
              if (
                (response && response.errno) ||
                (message && message.statusCode !== 200)
              ) {
                log.info("Group triggerTrackingGoal error", {
                  context: "triggerTrackingGoal",
                  response,
                  message,
                  params: req.body,
                  group,
                });
                res.sendStatus(500);
              } else {
                log.info("Group triggerTrackingGoal completed", {
                  context: "triggerTrackingGoal",
                  params: req.body,
                  group,
                });
                res.sendStatus(200);
              }
            });
            //
          } else {
            log.error("Error getting group for triggerTrackingGoal");
            res.sendStatus(404);
          }
        })
        .catch(function (error) {
          log.error("Error getting group for triggerTrackingGoal", { error });
          res.sendStatus(404);
        });
    }
  };
}
