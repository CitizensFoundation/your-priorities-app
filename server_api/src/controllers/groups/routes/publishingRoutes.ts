import type { Router } from "express";
import { CollectionImages } from "../../shared/CollectionImages.js";
import auth from "../../../authorization.cjs";
import { GroupNewsController } from "../GroupNewsController.js";
import { PageActions } from "../../shared/PageActions.js";
import { GroupReportsController } from "../GroupReportsController.js";

export function registerPublishingRoutes(router: Router) {
  const pages = new PageActions("group");
  router.get("/:groupId/pages", auth.can("view group"), pages.list);
  router.get(
    "/:groupId/pages_for_admin",
    auth.can("edit group"),
    pages.forAdmin,
  );
  router.put(
    "/:groupId/:type/start_report_creation",
    auth.can("edit group"),
    GroupReportsController.start,
  );
  router.get(
    "/:groupId/:jobId/report_creation_progress",
    auth.can("edit group"),
    GroupReportsController.progress,
  );
  //TODO: Fix this permission back to edit
  router.post(
    "/:groupId/:start_generating/ai_image",
    auth.can("view group"),
    CollectionImages.generate("group"),
  );
  //TODO: Fix this permission back to edit
  router.get(
    "/:groupId/:jobId/poll_for_generating_ai_image",
    auth.can("view group"),
    CollectionImages.progress,
  );
  router.get(
    "/:groupId/export_group",
    auth.can("edit group"),
    GroupReportsController.exportData,
  );
  router.get(
    "/:groupId/export_group_docx",
    auth.can("edit group"),
    GroupReportsController.exportDocx,
  );
  router.put(
    "/:groupId/:pageId/update_page_locale",
    auth.can("edit group"),
    pages.updateLocale,
  );
  router.put(
    "/:groupId/:pageId/update_page_weight",
    auth.can("edit group"),
    pages.updateWeight,
  );
  router.put(
    "/:groupId/:pageId/publish_page",
    auth.can("edit group"),
    pages.publish,
  );
  router.put(
    "/:groupId/:pageId/un_publish_page",
    auth.can("edit group"),
    pages.unpublish,
  );
  router.delete(
    "/:groupId/:pageId/delete_page",
    auth.can("edit group"),
    pages.remove,
  );
  router.post(
    "/:groupId/post/news_story",
    auth.isLoggedInNoAnonymousCheck,
    auth.can("add to group"),
    GroupNewsController.postStory,
  );
  router.post(
    "/:groupId/news_story",
    auth.isLoggedInNoAnonymousCheck,
    auth.can("add to group"),
    GroupNewsController.createStory,
  );
}
