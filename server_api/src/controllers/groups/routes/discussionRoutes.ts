import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { GroupCopyController } from "../GroupCopyController.js";
import { GroupTranslationController } from "../GroupTranslationController.js";
import { GroupPostsController } from "../GroupPostsController.js";
import { GroupCategoriesController } from "../GroupCategoriesController.js";

export function registerDiscussionRoutes(router: Router) {
  router.get(
    "/:id/translatedText",
    auth.can("view group"),
    GroupTranslationController.text,
  );
  router.get(
    "/:id/translatedSurveyQuestions",
    auth.can("view group"),
    GroupTranslationController.surveyQuestions,
  );
  router.get(
    "/:id/translatedRegistrationQuestions",
    auth.can("view group"),
    GroupTranslationController.registrationQuestions,
  );
  router.get(
    "/:id/search/:term",
    auth.can("view group"),
    GroupPostsController.search,
  );
  router.get(
    "/:id/posts/:filter/:categoryId{/:status}",
    auth.can("view group"),
    GroupPostsController.list,
  );
  router.get(
    "/:id/categories",
    auth.can("view group"),
    GroupCategoriesController.list,
  );
  router.get(
    "/:id/post_locations",
    auth.can("view group"),
    GroupCategoriesController.postLocations,
  );
  router.get(
    "/:id/categories_count/:tabName",
    auth.can("view group"),
    GroupCategoriesController.count,
  );
  router.put(
    "/:id/:groupId/mergeWithGroup",
    auth.can("edit group"),
    GroupCopyController.merge,
  );
}
