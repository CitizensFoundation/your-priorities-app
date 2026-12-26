import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { DomainDetailsController } from "../DomainDetailsController.js";
import { CollectionNews } from "../../shared/CollectionNews.js";
import { PageActions } from "../../shared/PageActions.js";
import { DomainMembersController } from "../DomainMembersController.js";

export function registerPublishingRoutes(router: Router) {
  const pages = new PageActions("domain");
  router.get(
    "/:domainId/availableCommunityFolders",
    auth.can("view domain"),
    DomainDetailsController.folders,
  );
  router.delete(
    "/:domainId/:activityId/delete_activity",
    auth.can("edit domain"),
    CollectionNews.removeActivity("domain"),
  );
  router.get("/:domainId/pages", auth.can("view domain"), pages.list);
  router.get(
    "/:domainId/pages_for_admin",
    auth.can("edit domain"),
    pages.forAdmin,
  );
  router.post("/:domainId/add_page", auth.can("edit domain"), pages.add);
  router.get(
    "/:domainId/users",
    auth.can("edit domain"),
    DomainMembersController.users,
  );
  router.get(
    "/:domainId/admin_users",
    auth.can("edit domain"),
    DomainMembersController.admins,
  );
  router.put(
    "/:domainId/:pageId/update_page_locale",
    auth.can("edit domain"),
    pages.updateLocale,
  );
  router.put(
    "/:domainId/:pageId/update_page_weight",
    auth.can("edit domain"),
    pages.updateWeight,
  );
  router.put(
    "/:domainId/:pageId/publish_page",
    auth.can("edit domain"),
    pages.publish,
  );
  router.put(
    "/:domainId/:pageId/un_publish_page",
    auth.can("edit domain"),
    pages.unpublish,
  );
  router.delete(
    "/:domainId/:pageId/delete_page",
    auth.can("edit domain"),
    pages.remove,
  );
  router.post(
    "/:domainId/news_story",
    auth.isLoggedInNoAnonymousCheck,
    auth.can("view domain"),
    CollectionNews.create("domain"),
  );
}
