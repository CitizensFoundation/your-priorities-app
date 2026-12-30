import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { GroupAttachmentsController } from "../GroupAttachmentsController.js";
import { CollectionNews } from "../../shared/CollectionNews.js";
import { GroupMembershipController } from "../GroupMembershipController.js";
import { GroupInvitationsController } from "../GroupInvitationsController.js";
import { PageActions } from "../../shared/PageActions.js";
import { GroupCreationController } from "../GroupCreationController.js";
import { GroupBulkRemovalController } from "../GroupBulkRemovalController.js";

export function registerMembershipRoutes(router: Router) {
  const pages = new PageActions("group");
  router.post(
    "/:id/getPresignedAttachmentURL",
    auth.can("add to group"),
    GroupAttachmentsController.signAttachment,
  );
  router.delete(
    "/:groupId/:activityId/delete_activity",
    auth.can("edit group"),
    CollectionNews.removeActivity("group"),
  );
  router.delete(
    "/:groupId/user_membership",
    auth.isLoggedInNoAnonymousCheck,
    auth.can("view group"),
    GroupMembershipController.leave,
  );
  router.post(
    "/:groupId/user_membership",
    auth.isLoggedInNoAnonymousCheck,
    auth.can("add to group"),
    GroupMembershipController.join,
  );
  router.post(
    "/:groupId/sendEmailInvitesForAnons",
    auth.can("edit group"),
    GroupInvitationsController.inviteAnonymousUsers,
  );
  router.post(
    "/:groupId/:userEmail/invite_user",
    auth.can("edit group"),
    GroupInvitationsController.inviteUser,
  );
  router.post("/:groupId/add_page", auth.can("edit group"), pages.add);
  router.post(
    "/:domainId/create_community_for_group",
    auth.can("create community"),
    GroupCreationController.createWithCommunity,
  );
  router.post(
    "/:communityId",
    auth.can("create group"),
    GroupCreationController.create,
  );
  router.delete(
    "/:groupId/:userId/remove_admin",
    auth.can("edit group"),
    GroupMembershipController.removeAdmin,
  );
  router.delete(
    "/:groupId/:userId/remove_promoter",
    auth.can("edit group"),
    GroupMembershipController.removePromoter,
  );
  router.get(
    "/:groupId/has_promotion_access",
    auth.can("view group"),
    GroupMembershipController.promotionAccess,
  );
  router.delete(
    "/:groupId/remove_many_admins",
    auth.can("edit group"),
    GroupBulkRemovalController.admins,
  );
  router.delete(
    "/:groupId/remove_many_promoters",
    auth.can("edit group"),
    GroupBulkRemovalController.promoters,
  );
  router.delete(
    "/:groupId/remove_many_users_and_delete_content",
    auth.can("edit group"),
    GroupBulkRemovalController.usersAndContent,
  );
  router.delete(
    "/:groupId/remove_many_users",
    auth.can("edit group"),
    GroupBulkRemovalController.users,
  );
  router.delete(
    "/:groupId/:userId/remove_and_delete_user_content",
    auth.can("edit group"),
    GroupMembershipController.removeUserAndContent,
  );
  router.delete(
    "/:groupId/:userId/remove_user",
    auth.can("edit group"),
    GroupMembershipController.removeUser,
  );
  router.post(
    "/:groupId/:email/add_admin",
    auth.can("edit group"),
    GroupMembershipController.addAdmin,
  );
  router.post(
    "/:groupId/:email/add_promoter",
    auth.can("edit group"),
    GroupMembershipController.addPromoter,
  );
}
