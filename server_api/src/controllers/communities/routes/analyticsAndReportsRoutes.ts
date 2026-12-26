import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { CommunityTranslationController } from "../CommunityTranslationController.js";
import { CommunityEditingController } from "../CommunityEditingController.js";
import { CommunityAnalyticsController } from "../CommunityAnalyticsController.js";
import { CommunityReportsController } from "../CommunityReportsController.js";
import { CommunityFraudController } from "../CommunityFraudController.js";

export function registerAnalyticsAndReportsRoutes(router: Router) {
  // WORD CLOUD
  router.get(
    "/:id/wordcloud",
    auth.can("edit community"),
    CommunityAnalyticsController.wordCloud,
  );
  // SIMILARITIES
  router.get(
    "/:id/similarities_weights",
    auth.can("edit community"),
    CommunityAnalyticsController.similarityWeights,
  );
  // STATS
  router.get(
    "/:id/stats_posts",
    auth.can("edit community"),
    CommunityAnalyticsController.postStats,
  );
  router.get(
    "/:id/stats_points",
    auth.can("edit community"),
    CommunityAnalyticsController.pointStats,
  );
  router.get(
    "/:id/stats_votes",
    auth.can("edit community"),
    CommunityAnalyticsController.voteStats,
  );
  router.get(
    "/:id/get_translation_texts",
    auth.can("edit community"),
    CommunityTranslationController.allTexts,
  );
  router.put(
    "/:id/update_translation",
    auth.can("edit community"),
    CommunityTranslationController.update,
  );
  router.get(
    "/:id/recursiveMap",
    auth.can("edit community"),
    CommunityAnalyticsController.recursiveMap,
  );
  router.put(
    "/:communityId/:type/start_report_creation",
    auth.can("edit community"),
    CommunityReportsController.start,
  );
  router.post(
    "/:id/clone",
    auth.can("edit community"),
    CommunityEditingController.clone,
  );
  router.get(
    "/:communityId/:jobId/report_creation_progress",
    auth.can("edit community"),
    CommunityReportsController.progress,
  );
  router.put(
    "/:communityId/:type/:selectedMethod/:collectionType/start_endorsement_fraud_action",
    auth.can("edit community"),
    CommunityFraudController.start,
  );
  router.get(
    "/:communityId/:jobId/endorsement_fraud_action_status",
    auth.can("edit community"),
    CommunityFraudController.progress,
  );
  router.get(
    "/:communityId/getFraudAudits",
    auth.can("edit community"),
    CommunityFraudController.audits,
  );
  router.get(
    "/:communityId/:type/getPlausibleSeries",
    auth.can("edit community marketing"),
    CommunityAnalyticsController.series,
  );
  router.put(
    "/:communityId/plausibleStatsProxy",
    auth.can("edit community marketing"),
    CommunityAnalyticsController.proxyStats,
  );
}
