import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { upload, uploadDox } from "../uploads.js";
import { GroupAttachmentsController } from "../GroupAttachmentsController.js";
import { GroupTranslationController } from "../GroupTranslationController.js";
import { GroupAnalyticsController } from "../GroupAnalyticsController.js";
import { GroupTemplatesController } from "../GroupTemplatesController.js";

export function registerAnalyticsAndTranslationsRoutes(router: Router) {
  // WORD CLOUD
  router.get(
    "/:id/wordcloud",
    auth.can("edit group"),
    GroupAnalyticsController.wordCloud,
  );
  // SIMILARITIES
  router.get(
    "/:id/similarities_weights",
    auth.can("edit group"),
    GroupAnalyticsController.similarityWeights,
  );
  // STATS
  router.get(
    "/:id/stats_posts",
    auth.can("edit group"),
    GroupAnalyticsController.postStats,
  );
  router.get(
    "/:id/stats_points",
    auth.can("edit group"),
    GroupAnalyticsController.pointStats,
  );
  router.get(
    "/:id/stats_votes",
    auth.can("edit group"),
    GroupAnalyticsController.voteStats,
  );
  router.get(
    "/:id/get_translation_texts",
    auth.can("edit group"),
    GroupTranslationController.allTexts,
  );
  router.put(
    "/:id/update_translation",
    auth.can("edit group"),
    GroupTranslationController.update,
  );
  router.put(
    "/:id/update_structured_translations",
    auth.can("edit group"),
    GroupTranslationController.updateStructured,
  );
  //TODO: Old remove only here for cached serviceworker clients
  router.post(
    "/:id/upload_document",
    auth.can("add to group"),
    upload.single("file"),
    GroupAttachmentsController.uploadDocument,
  );
  router.put(
    "/:id/convert_docx_survey_to_json",
    uploadDox.single("file"),
    GroupAttachmentsController.convertSurvey,
  );
  router.put(
    "/:groupId/plausibleStatsProxy",
    auth.can("edit group marketing"),
    GroupAnalyticsController.proxyStats,
  );
  router.get(
    "/:domainId/getTemplates",
    auth.can("view domain"),
    GroupTemplatesController.list,
  );
  router.get(
    "/:groupId/:type/getPlausibleSeries",
    auth.can("edit group marketing"),
    GroupAnalyticsController.series,
  );
}
