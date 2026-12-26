import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { GroupImagesController } from "../GroupImagesController.js";
import { GroupMembersController } from "../GroupMembersController.js";
import { GroupEditingController } from "../GroupEditingController.js";
import { GroupCopyController } from "../GroupCopyController.js";
import { GroupDetailsController } from "../GroupDetailsController.js";

export function registerManagementRoutes(router: Router) {
  router.get(
    "/:groupId/admin_users",
    auth.can("edit group"),
    GroupMembersController.admins,
  );
  router.get(
    "/:groupId/promotion_users",
    auth.can("edit group"),
    GroupMembersController.promoters,
  );
  router.get(
    "/:groupId/users",
    auth.can("edit group"),
    GroupMembersController.users,
  );
  router.get(
    "/:groupId/default_post_image/:imageId",
    auth.can("view group"),
    GroupImagesController.defaultPostImage,
  );
  router.put("/:id", auth.can("edit group"), GroupEditingController.update);
  router.delete("/:id", auth.can("edit group"), GroupEditingController.remove);
  router.delete(
    "/:id/delete_content",
    auth.can("edit group"),
    GroupEditingController.deleteContent,
  );
  router.delete(
    "/:id/anonymize_content",
    auth.can("edit group"),
    GroupEditingController.anonymizeContent,
  );
  router.post("/:id/clone", auth.can("edit group"), GroupCopyController.clone);
  router.post(
    "/:id/cloneToCommunity/:communityId",
    auth.can("edit group"),
    GroupCopyController.cloneToCommunity,
  );
  router.get(
    "/:id/checkNonOpenPosts",
    auth.can("view group"),
    GroupDetailsController.hasNonOpenPosts,
  );
  router.get(
    "/:id/configuration",
    auth.can("view group"),
    GroupDetailsController.configuration,
  );
  router.get(
    "/:groupFolderId/groupFolder",
    auth.can("view group"),
    GroupDetailsController.folder,
  );
  router.get("/:id", auth.can("view group"), GroupDetailsController.get);
}
