import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { CommunityDetailsController } from "../CommunityDetailsController.js";
import { CommunityNewsController } from "../CommunityNewsController.js";
import { PageActions } from "../../shared/PageActions.js";
import { CommunityMembersController } from "../CommunityMembersController.js";
import { CommunityPostsController } from "../CommunityPostsController.js";
import { CommunityTranslationController } from "../CommunityTranslationController.js";

export function registerPublishingRoutes(router: Router) {
  const pages = new PageActions("community");
  router.get("/:communityId/pages", auth.can("view community"), pages.list);
  router.get(
    "/:communityId/pages_for_admin",
    auth.can("edit community"),
    pages.forAdmin,
  );
  router.post("/:communityId/add_page", auth.can("edit community"), pages.add);
  router.put(
    "/:communityId/:pageId/update_page_locale",
    auth.can("edit community"),
    pages.updateLocale,
  );
  router.put(
    "/:communityId/:pageId/update_page_weight",
    auth.can("edit community"),
    pages.updateWeight,
  );
  router.put(
    "/:communityId/:pageId/publish_page",
    auth.can("edit community"),
    pages.publish,
  );
  router.put(
    "/:communityId/:pageId/un_publish_page",
    auth.can("edit community"),
    pages.unpublish,
  );
  router.delete(
    "/:communityId/:pageId/delete_page",
    auth.can("edit community"),
    pages.remove,
  );
  router.post(
    "/:communityId/news_story",
    auth.isLoggedInNoAnonymousCheck,
    auth.can("view community"),
    CommunityNewsController.create,
  );
  router.get(
    "/:communityId/admin_users",
    auth.can("edit community"),
    CommunityMembersController.admins,
  );
  router.get(
    "/:communityId/promotion_users",
    auth.can("edit community"),
    CommunityMembersController.promoters,
  );
  router.get(
    "/:communityId/users",
    auth.can("edit community"),
    CommunityMembersController.users,
  );
  router.get(
    "/:communityId/posts",
    auth.can("view community"),
    CommunityPostsController.list,
  );
  router.get(
    "/:id",
    auth.can("view community"),
    CommunityDetailsController.get,
  );
  router.get(
    "/:id/basic",
    auth.can("view community"),
    CommunityDetailsController.basic,
  );
  router.get(
    "/:id/translatedText",
    auth.can("view community"),
    CommunityTranslationController.text,
  );
}
