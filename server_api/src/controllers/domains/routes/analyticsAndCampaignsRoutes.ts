import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { DomainAnalyticsController } from "../DomainAnalyticsController.js";
import { CollectionCampaigns } from "../../shared/CollectionCampaigns.js";
import { CollectionImages } from "../../shared/CollectionImages.js";

export function registerAnalyticsAndCampaignsRoutes(router: Router) {
  const campaigns = new CollectionCampaigns("domain");
  // WORD CLOUD
  router.get(
    "/:id/wordcloud",
    auth.can("edit domain"),
    DomainAnalyticsController.wordCloud,
  );
  // SIMILARITIES
  router.get(
    "/:id/similarities_weights",
    auth.can("edit domain"),
    DomainAnalyticsController.similarityWeights,
  );
  // STATS
  router.get(
    "/:id/stats_posts",
    auth.can("edit domain"),
    DomainAnalyticsController.postStats,
  );
  router.get(
    "/:id/stats_points",
    auth.can("edit domain"),
    DomainAnalyticsController.pointStats,
  );
  router.get(
    "/:id/stats_votes",
    auth.can("edit domain"),
    DomainAnalyticsController.voteStats,
  );
  router.put(
    "/:domainId/plausibleStatsProxy",
    auth.can("edit domain"),
    DomainAnalyticsController.proxyStats,
  );
  router.get(
    "/:domainId/get_campaigns",
    auth.can("edit domain"),
    campaigns.list,
  );
  router.post(
    "/:domainId/create_campaign",
    auth.can("edit domain"),
    campaigns.create,
  );
  router.put(
    "/:domainId/:campaignId/update_campaign",
    auth.can("edit domain"),
    campaigns.update,
  );
  router.delete(
    "/:domainId/:campaignId/delete_campaign",
    auth.can("edit domain"),
    campaigns.remove,
  );
  //TODO: Move permission back to edit after figuring out how
  router.post(
    "/:domainId/:start_generating/ai_image",
    auth.can("view domain"),
    CollectionImages.generate("domain"),
  );
  //TODO: Move permission back to edit after figuring out how
  router.get(
    "/:domainId/:jobId/poll_for_generating_ai_image",
    auth.can("view domain"),
    CollectionImages.progress,
  );
}
