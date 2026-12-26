import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { CommunityDetailsController } from "../CommunityDetailsController.js";
import { CommunityNewsController } from "../CommunityNewsController.js";
import { CommunityMembershipController } from "../CommunityMembershipController.js";
import { CommunityInvitationsController } from "../CommunityInvitationsController.js";
import { CommunityBulkRemovalController } from "../CommunityBulkRemovalController.js";

export function registerMembershipRoutes(router: Router) {
  router.get(
    "/:communityFolderId/communityFolders",
    auth.can("view community"),
    CommunityDetailsController.folder,
  );
  router.delete(
    "/:communityId/:activityId/delete_activity",
    auth.can("edit community"),
    CommunityNewsController.removeActivity,
  );
  router.delete(
    "/:communityId/user_membership",
    auth.isLoggedInNoAnonymousCheck,
    auth.can("view community"),
    CommunityMembershipController.leave,
  );
  router.post(
    "/:communityId/user_membership",
    auth.isLoggedInNoAnonymousCheck,
    auth.can("view community"),
    CommunityMembershipController.join,
  );
  router.get(
    "/:domainId/getTemplates",
    auth.can("view domain"),
    CommunityDetailsController.templates,
  );
  router.post(
    "/:communityId/:userEmail/invite_user",
    auth.can("edit community"),
    CommunityInvitationsController.invite,
  );
  router.delete(
    "/:communityId/remove_many_admins",
    auth.can("edit community"),
    CommunityBulkRemovalController.admins,
  );
  router.delete(
    "/:communityId/remove_many_promoters",
    auth.can("edit community"),
    CommunityBulkRemovalController.promoters,
  );
  router.delete(
    "/:communityId/remove_many_users_and_delete_content",
    auth.can("edit community"),
    CommunityBulkRemovalController.usersAndContent,
  );
  router.delete(
    "/:communityId/remove_many_users",
    auth.can("edit community"),
    CommunityBulkRemovalController.users,
  );
  router.delete(
    "/:communityId/:userId/remove_and_delete_user_content",
    auth.can("edit community"),
    CommunityMembershipController.removeWithContent,
  );
  router.delete(
    "/:communityId/:userId/remove_admin",
    auth.can("edit community"),
    CommunityMembershipController.removeAdmin,
  );
  router.delete(
    "/:communityId/:userId/remove_promoter",
    auth.can("edit community"),
    CommunityMembershipController.removePromoter,
  );
  router.delete(
    "/:communityId/:userId/remove_user",
    auth.can("edit community"),
    CommunityMembershipController.removeUser,
  );
  router.post(
    "/:communityId/:email/add_admin",
    auth.can("edit community"),
    CommunityMembershipController.addAdmin,
  );
  router.post(
    "/:communityId/:email/add_promoter",
    auth.can("edit community"),
    CommunityMembershipController.addPromoter,
  );
}
