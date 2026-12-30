import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { DomainMembersController } from "../DomainMembersController.js";
import { DomainModerationController } from "../DomainModerationController.js";
import { DomainBulkRemovalController } from "../DomainBulkRemovalController.js";
import { DomainMembershipController } from "../DomainMembershipController.js";

export function registerMembershipAndModerationRoutes(router: Router) {
  // MODERATION
  router.delete(
    "/:domainId/:itemId/:itemType/:actionType/process_one_moderation_item",
    auth.can("edit domain"),
    DomainModerationController.processOne,
  );
  router.delete(
    "/:domainId/:actionType/process_many_moderation_item",
    auth.can("edit domain"),
    DomainModerationController.processMany,
  );
  router.get(
    "/:domainId/flagged_content",
    auth.can("edit domain"),
    DomainModerationController.flagged,
  );
  router.get(
    "/:domainId/moderate_all_content",
    auth.can("edit domain"),
    DomainModerationController.all,
  );
  router.get(
    "/:domainId/flagged_content_count",
    auth.can("edit domain"),
    DomainModerationController.count,
  );
  router.delete(
    "/:domainId/remove_many_admins",
    auth.can("edit domain"),
    DomainBulkRemovalController.admins,
  );
  router.delete(
    "/:domainId/remove_many_users_and_delete_content",
    auth.can("edit domain"),
    DomainBulkRemovalController.usersAndContent,
  );
  router.delete(
    "/:domainId/remove_many_users",
    auth.can("edit domain"),
    DomainBulkRemovalController.users,
  );
  router.delete(
    "/:domainId/:userId/remove_and_delete_user_content",
    auth.can("edit domain"),
    DomainMembershipController.removeWithContent,
  );
  router.delete(
    "/:domainId/:userId/remove_admin",
    auth.can("edit domain"),
    DomainMembershipController.removeAdmin,
  );
  router.post(
    "/:domainId/:email/add_admin",
    auth.can("edit domain"),
    DomainMembershipController.addAdmin,
  );
  router.delete(
    "/:domainId/:userId/remove_user",
    auth.can("edit domain"),
    DomainMembershipController.removeUser,
  );
  router.get(
    "/:domainId/export_logins",
    auth.can("edit domain"),
    DomainMembersController.exportLogins,
  );
}
