import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { CommunityDetailsController } from "../CommunityDetailsController.js";
import { CollectionCampaigns } from "../../shared/CollectionCampaigns.js";
import { CollectionImages } from "../../shared/CollectionImages.js";

export function registerCampaignsAndMediaRoutes(router: Router) {
  const campaigns = new CollectionCampaigns("community");
  router.get(
    "/:communityId/get_campaigns",
    auth.can("edit community marketing"),
    campaigns.list,
  );
  router.post(
    "/:communityId/create_campaign",
    auth.can("edit community marketing"),
    campaigns.create,
  );
  router.put(
    "/:communityId/:campaignId/update_campaign",
    auth.can("edit community marketing"),
    campaigns.update,
  );
  router.delete(
    "/:communityId/:campaignId/delete_campaign",
    auth.can("edit community marketing"),
    campaigns.remove,
  );
  router.get(
    "/:communityId/group_folders_simple",
    auth.can("edit community"),
    CommunityDetailsController.groupFolders,
  );
  //TODO: Fix this permission back to edit
  router.post(
    "/:communityId/:start_generating/ai_image",
    auth.can("view community"),
    CollectionImages.generate("community"),
  );
  //TODO: Fix this permission back to edit
  router.get(
    "/:communityId/:jobId/poll_for_generating_ai_image",
    auth.can("view community"),
    CollectionImages.progress,
  );
}
