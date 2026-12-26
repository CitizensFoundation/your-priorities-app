import { Router } from "express";
import auth from "../authorization.cjs";
import { DomainDetailsController } from "./domains/DomainDetailsController.js";
import { DomainNewsController } from "./domains/DomainNewsController.js";
import { PageActions } from "./shared/PageActions.js";
import { DomainMembersController } from "./domains/DomainMembersController.js";
import { DomainEditingController } from "./domains/DomainEditingController.js";
import { DomainModerationController } from "./domains/DomainModerationController.js";
import { DomainBulkRemovalController } from "./domains/DomainBulkRemovalController.js";
import { DomainMembershipController } from "./domains/DomainMembershipController.js";
import { DomainAnalyticsController } from "./domains/DomainAnalyticsController.js";
import { CollectionCampaigns } from "./shared/CollectionCampaigns.js";
import { CollectionImages } from "./shared/CollectionImages.js";

const router: Router = Router();
const pages = new PageActions("domain");
const campaigns = new CollectionCampaigns("domain");

router.get(
  "/:domainId/availableCommunityFolders",
  auth.can("view domain"),
  DomainDetailsController.folders,
);
router.delete(
  "/:domainId/:activityId/delete_activity",
  auth.can("edit domain"),
  DomainNewsController.removeActivity,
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
  DomainNewsController.create,
);
router.get("/oldBoot", DomainDetailsController.oldBoot);
router.get("/", DomainDetailsController.boot);
router.get(
  "/:id/translatedText",
  auth.can("view domain"),
  DomainDetailsController.text,
);
router.get("/:id", auth.can("view domain"), DomainDetailsController.get);
// Update existing domain
router.put("/:id", auth.can("edit domain"), DomainEditingController.update);
router.get(
  "/:id/my_domains",
  auth.can("view domain"),
  DomainDetailsController.mine,
);
router.post("/:id", auth.can("edit domain"), DomainEditingController.create);
router.delete("/:id", auth.can("edit domain"), DomainEditingController.remove);
router.get(":id/news", auth.can("view domain"), DomainNewsController.list);
// MODERATION
router.delete(
  "/:domainId/:itemId/:itemType/:actionType/process_one_moderation_item",
  auth.can("edit domain"),
  DomainModerationController.processOne,
);
router.delete(
  "/:domainId/:actionType/process_many_moderation_item",
  auth.can("edit domain"),
  DomainModerationController.processMany,
);
router.get(
  "/:domainId/flagged_content",
  auth.can("edit domain"),
  DomainModerationController.flagged,
);
router.get(
  "/:domainId/moderate_all_content",
  auth.can("edit domain"),
  DomainModerationController.all,
);
router.get(
  "/:domainId/flagged_content_count",
  auth.can("edit domain"),
  DomainModerationController.count,
);
router.delete(
  "/:domainId/remove_many_admins",
  auth.can("edit domain"),
  DomainBulkRemovalController.admins,
);
router.delete(
  "/:domainId/remove_many_users_and_delete_content",
  auth.can("edit domain"),
  DomainBulkRemovalController.usersAndContent,
);
router.delete(
  "/:domainId/remove_many_users",
  auth.can("edit domain"),
  DomainBulkRemovalController.users,
);
router.delete(
  "/:domainId/:userId/remove_and_delete_user_content",
  auth.can("edit domain"),
  DomainMembershipController.removeWithContent,
);
router.delete(
  "/:domainId/:userId/remove_admin",
  auth.can("edit domain"),
  DomainMembershipController.removeAdmin,
);
router.post(
  "/:domainId/:email/add_admin",
  auth.can("edit domain"),
  DomainMembershipController.addAdmin,
);
router.delete(
  "/:domainId/:userId/remove_user",
  auth.can("edit domain"),
  DomainMembershipController.removeUser,
);
router.get(
  "/:domainId/export_logins",
  auth.can("edit domain"),
  DomainMembersController.exportLogins,
);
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
router.get("/:domainId/get_campaigns", auth.can("edit domain"), campaigns.list);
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

export default router;
