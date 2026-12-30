import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { CollectionCampaigns } from "../../shared/CollectionCampaigns.js";
import { GroupContentController } from "../GroupContentController.js";

export function registerCampaignsAndContentRoutes(router: Router) {
  const campaigns = new CollectionCampaigns("group");
  router.get(
    "/:groupId/get_campaigns",
    auth.can("edit group marketing"),
    campaigns.list,
  );
  router.post(
    "/:groupId/create_campaign",
    auth.can("edit group marketing"),
    campaigns.create,
  );
  router.put(
    "/:groupId/:campaignId/update_campaign",
    auth.can("edit group marketing"),
    campaigns.update,
  );
  router.delete(
    "/:groupId/:campaignId/delete_campaign",
    auth.can("edit group marketing"),
    campaigns.remove,
  );
  router.get(
    "/:groupId/get_posts_with_public_private",
    auth.can("view group"),
    GroupContentController.publicAndPrivatePosts,
  );
  router.get(
    "/:groupId/:pointId/get_parent_point",
    auth.can("view group"),
    GroupContentController.parentPoint,
  );
}
