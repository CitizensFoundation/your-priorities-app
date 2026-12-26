import { Router } from "express";
import auth from "../authorization.cjs";
import { CommunityDetailsController } from "./communities/CommunityDetailsController.js";
import { CommunityNewsController } from "./communities/CommunityNewsController.js";
import { CommunityMembershipController } from "./communities/CommunityMembershipController.js";
import { CommunityInvitationsController } from "./communities/CommunityInvitationsController.js";
import { CommunityBulkRemovalController } from "./communities/CommunityBulkRemovalController.js";
import { PageActions } from "./shared/PageActions.js";
import { CommunityMembersController } from "./communities/CommunityMembersController.js";
import { CommunityPostsController } from "./communities/CommunityPostsController.js";
import { CommunityTranslationController } from "./communities/CommunityTranslationController.js";
import { CommunityEditingController } from "./communities/CommunityEditingController.js";
import { CommunityModerationController } from "./communities/CommunityModerationController.js";
import { CommunityExportController } from "./communities/CommunityExportController.js";
import { CommunityLoginListController } from "./communities/CommunityLoginListController.js";
import { CommunityAnalyticsController } from "./communities/CommunityAnalyticsController.js";
import { CommunityReportsController } from "./communities/CommunityReportsController.js";
import { CommunityFraudController } from "./communities/CommunityFraudController.js";
import { CollectionCampaigns } from "./shared/CollectionCampaigns.js";
import { CollectionImages } from "./shared/CollectionImages.js";

const router: Router = Router();
const pages = new PageActions("community");
const campaigns = new CollectionCampaigns("community");

router.get(
  "/:communityFolderId/communityFolders",
  auth.can("view community"),
  CommunityDetailsController.folder,
);
router.delete(
  "/:communityId/:activityId/delete_activity",
  auth.can("edit community"),
  CommunityNewsController.removeActivity,
);
router.delete(
  "/:communityId/user_membership",
  auth.isLoggedInNoAnonymousCheck,
  auth.can("view community"),
  CommunityMembershipController.leave,
);
router.post(
  "/:communityId/user_membership",
  auth.isLoggedInNoAnonymousCheck,
  auth.can("view community"),
  CommunityMembershipController.join,
);
router.get(
  "/:domainId/getTemplates",
  auth.can("view domain"),
  CommunityDetailsController.templates,
);
router.post(
  "/:communityId/:userEmail/invite_user",
  auth.can("edit community"),
  CommunityInvitationsController.invite,
);
router.delete(
  "/:communityId/remove_many_admins",
  auth.can("edit community"),
  CommunityBulkRemovalController.admins,
);
router.delete(
  "/:communityId/remove_many_promoters",
  auth.can("edit community"),
  CommunityBulkRemovalController.promoters,
);
router.delete(
  "/:communityId/remove_many_users_and_delete_content",
  auth.can("edit community"),
  CommunityBulkRemovalController.usersAndContent,
);
router.delete(
  "/:communityId/remove_many_users",
  auth.can("edit community"),
  CommunityBulkRemovalController.users,
);
router.delete(
  "/:communityId/:userId/remove_and_delete_user_content",
  auth.can("edit community"),
  CommunityMembershipController.removeWithContent,
);
router.delete(
  "/:communityId/:userId/remove_admin",
  auth.can("edit community"),
  CommunityMembershipController.removeAdmin,
);
router.delete(
  "/:communityId/:userId/remove_promoter",
  auth.can("edit community"),
  CommunityMembershipController.removePromoter,
);
router.delete(
  "/:communityId/:userId/remove_user",
  auth.can("edit community"),
  CommunityMembershipController.removeUser,
);
router.post(
  "/:communityId/:email/add_admin",
  auth.can("edit community"),
  CommunityMembershipController.addAdmin,
);
router.post(
  "/:communityId/:email/add_promoter",
  auth.can("edit community"),
  CommunityMembershipController.addPromoter,
);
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
router.get("/:id", auth.can("view community"), CommunityDetailsController.get);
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
router.post(
  "/:domainId",
  auth.can("create community"),
  CommunityEditingController.create,
);
router.put(
  "/:id",
  auth.can("edit community"),
  CommunityEditingController.update,
);
router.delete(
  "/:id",
  auth.can("edit community"),
  CommunityEditingController.remove,
);
router.delete(
  "/:id/delete_content",
  auth.can("edit community"),
  CommunityEditingController.deleteContent,
);
router.delete(
  "/:id/anonymize_content",
  auth.can("edit community"),
  CommunityEditingController.anonymizeContent,
);
router.get(
  "/:id/post_locations",
  auth.can("view community"),
  CommunityPostsController.locations,
);
// Moderation
router.delete(
  "/:communityId/:itemId/:itemType/:actionType/process_one_moderation_item",
  auth.can("edit community"),
  CommunityModerationController.processOne,
);
router.delete(
  "/:communityId/:actionType/process_many_moderation_item",
  auth.can("edit community"),
  CommunityModerationController.processMany,
);
router.get(
  "/:communityId/flagged_content",
  auth.can("edit community"),
  CommunityModerationController.flagged,
);
router.get(
  "/:communityId/moderate_all_content",
  auth.can("edit community"),
  CommunityModerationController.all,
);
router.get(
  "/:communityId/flagged_content_count",
  auth.can("edit community"),
  CommunityModerationController.count,
);
router.get(
  "/:communityId/export_users",
  auth.can("edit community"),
  CommunityExportController.users,
);
router.get(
  "/:communityId/export_logins",
  auth.can("edit community"),
  CommunityExportController.logins,
);
router.get(
  "/:communityId/:ssnListId/ssn_login_list_count",
  auth.can("edit community"),
  CommunityLoginListController.count,
);
router.delete(
  "/:communityId/:ssnListId/delete_ssn_login_list",
  auth.can("edit community"),
  CommunityLoginListController.clear,
);
router.post(
  "/:communityId/upload_ssn_login_list",
  auth.can("edit community"),
  CommunityLoginListController.upload,
);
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

export default router;
