import { GroupListsController } from "../GroupListsController.js";
import { GroupTrackingController } from "../GroupTrackingController.js";
import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { GroupModerationController } from "../GroupModerationController.js";
import { GroupMarketingController } from "../GroupMarketingController.js";
import { GroupSurveyController } from "../GroupSurveyController.js";

export function registerModerationAndMarketingRoutes(router: Router) {
  // Moderation
  router.delete(
    "/:groupId/:itemId/:itemType/:actionType/process_one_moderation_item",
    auth.can("edit group"),
    GroupModerationController.processOne,
  );
  router.delete(
    "/:groupId/:actionType/process_many_moderation_item",
    auth.can("edit group"),
    GroupModerationController.processMany,
  );
  router.get(
    "/:groupId/flagged_content",
    auth.can("edit group"),
    GroupModerationController.flagged,
  );
  router.get(
    "/:groupId/moderate_all_content",
    auth.can("edit group"),
    GroupModerationController.all,
  );
  router.get(
    "/:groupId/flagged_content_count",
    auth.can("edit group"),
    GroupModerationController.count,
  );
  // CAMPAIGNS
  router.post(
    "/:id/campaignCreateAndStart",
    auth.can("edit group"),
    GroupMarketingController.startCampaign,
  );
  router.get(
    "/:groupId/:jobId/getCampaignSendStatus",
    auth.can("edit group"),
    GroupMarketingController.campaignStatus,
  );
  router.get(
    "/:id/getCampaigns",
    auth.can("edit group"),
    GroupMarketingController.campaigns,
  );
  // LISTS
  router.get("/:id/getList", auth.can("edit group"), GroupListsController.list);
  router.put(
    "/:id/:listId/addListUsers",
    auth.can("edit group"),
    GroupListsController.addUsers,
  );
  router.get(
    "/:id/:listId/getListUsers",
    auth.can("edit group"),
    GroupListsController.listUsers,
  );
  router.post(
    "/:id/marketingTrackingOpen",
    auth.can("view group"),
    GroupTrackingController.trackOpen,
  );
  router.post(
    "/:id/triggerTrackingGoal",
    auth.can("view group"),
    GroupTrackingController.trackGoal,
  );
  router.put(
    "/:id/:pointId/adminComment",
    auth.can("edit group"),
    GroupModerationController.adminComment,
  );
  router.get(
    "/:groupId/survey",
    auth.can("view group"),
    GroupSurveyController.get,
  );
  router.post(
    "/:groupId/survey",
    auth.can("view group"),
    GroupSurveyController.submit,
  );
}
