import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { CommunityPostsController } from "../CommunityPostsController.js";
import { CommunityEditingController } from "../CommunityEditingController.js";
import { CommunityModerationController } from "../CommunityModerationController.js";
import { CommunityExportController } from "../CommunityExportController.js";
import { CommunityLoginListController } from "../CommunityLoginListController.js";

export function registerManagementRoutes(router: Router) {
  router.post(
    "/:domainId",
    auth.can("create community"),
    CommunityEditingController.create,
  );
  router.put(
    "/:id",
    auth.can("edit community"),
    CommunityEditingController.update,
  );
  router.delete(
    "/:id",
    auth.can("edit community"),
    CommunityEditingController.remove,
  );
  router.delete(
    "/:id/delete_content",
    auth.can("edit community"),
    CommunityEditingController.deleteContent,
  );
  router.delete(
    "/:id/anonymize_content",
    auth.can("edit community"),
    CommunityEditingController.anonymizeContent,
  );
  router.get(
    "/:id/post_locations",
    auth.can("view community"),
    CommunityPostsController.locations,
  );
  // Moderation
  router.delete(
    "/:communityId/:itemId/:itemType/:actionType/process_one_moderation_item",
    auth.can("edit community"),
    CommunityModerationController.processOne,
  );
  router.delete(
    "/:communityId/:actionType/process_many_moderation_item",
    auth.can("edit community"),
    CommunityModerationController.processMany,
  );
  router.get(
    "/:communityId/flagged_content",
    auth.can("edit community"),
    CommunityModerationController.flagged,
  );
  router.get(
    "/:communityId/moderate_all_content",
    auth.can("edit community"),
    CommunityModerationController.all,
  );
  router.get(
    "/:communityId/flagged_content_count",
    auth.can("edit community"),
    CommunityModerationController.count,
  );
  router.get(
    "/:communityId/export_users",
    auth.can("edit community"),
    CommunityExportController.users,
  );
  router.get(
    "/:communityId/export_logins",
    auth.can("edit community"),
    CommunityExportController.logins,
  );
  router.get(
    "/:communityId/:ssnListId/ssn_login_list_count",
    auth.can("edit community"),
    CommunityLoginListController.count,
  );
  router.delete(
    "/:communityId/:ssnListId/delete_ssn_login_list",
    auth.can("edit community"),
    CommunityLoginListController.clear,
  );
  router.post(
    "/:communityId/upload_ssn_login_list",
    auth.can("edit community"),
    CommunityLoginListController.upload,
  );
}
