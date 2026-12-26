import { CollectionImages } from "./shared/CollectionImages.js";
import { Router } from "express";
import auth from "../authorization.cjs";
import { upload, uploadDox } from "./groups/uploads.js";
import { GroupAttachmentsController } from "./groups/GroupAttachmentsController.js";
import { GroupNewsController } from "./groups/GroupNewsController.js";
import { GroupMembershipController } from "./groups/GroupMembershipController.js";
import { GroupInvitationsController } from "./groups/GroupInvitationsController.js";
import { GroupPagesController } from "./groups/GroupPagesController.js";
import { GroupCreationController } from "./groups/GroupCreationController.js";
import { GroupBulkRemovalController } from "./groups/GroupBulkRemovalController.js";
import { GroupReportsController } from "./groups/GroupReportsController.js";
import { GroupImagesController } from "./groups/GroupImagesController.js";
import { GroupMembersController } from "./groups/GroupMembersController.js";
import { GroupEditingController } from "./groups/GroupEditingController.js";
import { GroupCopyController } from "./groups/GroupCopyController.js";
import { GroupDetailsController } from "./groups/GroupDetailsController.js";
import { GroupTranslationController } from "./groups/GroupTranslationController.js";
import { GroupPostsController } from "./groups/GroupPostsController.js";
import { GroupCategoriesController } from "./groups/GroupCategoriesController.js";
import { GroupModerationController } from "./groups/GroupModerationController.js";
import { GroupMarketingController } from "./groups/GroupMarketingController.js";
import { GroupSurveyController } from "./groups/GroupSurveyController.js";
import { GroupAnalyticsController } from "./groups/GroupAnalyticsController.js";
import { GroupTemplatesController } from "./groups/GroupTemplatesController.js";
import { GroupCampaignsController } from "./groups/GroupCampaignsController.js";
import { GroupContentController } from "./groups/GroupContentController.js";

const router: Router = Router();

router.post(
  "/:id/getPresignedAttachmentURL",
  auth.can("add to group"),
  GroupAttachmentsController.signAttachment,
);
router.delete(
  "/:groupId/:activityId/delete_activity",
  auth.can("edit group"),
  GroupNewsController.removeActivity,
);
router.delete(
  "/:groupId/user_membership",
  auth.isLoggedInNoAnonymousCheck,
  auth.can("view group"),
  GroupMembershipController.leave,
);
router.post(
  "/:groupId/user_membership",
  auth.isLoggedInNoAnonymousCheck,
  auth.can("add to group"),
  GroupMembershipController.join,
);
router.post(
  "/:groupId/sendEmailInvitesForAnons",
  auth.can("edit group"),
  GroupInvitationsController.inviteAnonymousUsers,
);
router.post(
  "/:groupId/:userEmail/invite_user",
  auth.can("edit group"),
  GroupInvitationsController.inviteUser,
);
router.post(
  "/:groupId/add_page",
  auth.can("edit group"),
  GroupPagesController.add,
);
router.post(
  "/:domainId/create_community_for_group",
  auth.can("create community"),
  GroupCreationController.createWithCommunity,
);
router.post(
  "/:communityId",
  auth.can("create group"),
  GroupCreationController.create,
);
router.delete(
  "/:groupId/:userId/remove_admin",
  auth.can("edit group"),
  GroupMembershipController.removeAdmin,
);
router.delete(
  "/:groupId/:userId/remove_promoter",
  auth.can("edit group"),
  GroupMembershipController.removePromoter,
);
router.get(
  "/:groupId/has_promotion_access",
  auth.can("view group"),
  GroupMembershipController.promotionAccess,
);
router.delete(
  "/:groupId/remove_many_admins",
  auth.can("edit group"),
  GroupBulkRemovalController.admins,
);
router.delete(
  "/:groupId/remove_many_promoters",
  auth.can("edit group"),
  GroupBulkRemovalController.promoters,
);
router.delete(
  "/:groupId/remove_many_users_and_delete_content",
  auth.can("edit group"),
  GroupBulkRemovalController.usersAndContent,
);
router.delete(
  "/:groupId/remove_many_users",
  auth.can("edit group"),
  GroupBulkRemovalController.users,
);
router.delete(
  "/:groupId/:userId/remove_and_delete_user_content",
  auth.can("edit group"),
  GroupMembershipController.removeUserAndContent,
);
router.delete(
  "/:groupId/:userId/remove_user",
  auth.can("edit group"),
  GroupMembershipController.removeUser,
);
router.post(
  "/:groupId/:email/add_admin",
  auth.can("edit group"),
  GroupMembershipController.addAdmin,
);
router.post(
  "/:groupId/:email/add_promoter",
  auth.can("edit group"),
  GroupMembershipController.addPromoter,
);
router.get(
  "/:groupId/pages",
  auth.can("view group"),
  GroupPagesController.list,
);
router.get(
  "/:groupId/pages_for_admin",
  auth.can("edit group"),
  GroupPagesController.forAdmin,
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
  GroupPagesController.updateLocale,
);
router.put(
  "/:groupId/:pageId/update_page_weight",
  auth.can("edit group"),
  GroupPagesController.updateWeight,
);
router.put(
  "/:groupId/:pageId/publish_page",
  auth.can("edit group"),
  GroupPagesController.publish,
);
router.put(
  "/:groupId/:pageId/un_publish_page",
  auth.can("edit group"),
  GroupPagesController.unpublish,
);
router.delete(
  "/:groupId/:pageId/delete_page",
  auth.can("edit group"),
  GroupPagesController.remove,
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
router.get(
  "/:groupId/admin_users",
  auth.can("edit group"),
  GroupMembersController.admins,
);
router.get(
  "/:groupId/promotion_users",
  auth.can("edit group"),
  GroupMembersController.promoters,
);
router.get(
  "/:groupId/users",
  auth.can("edit group"),
  GroupMembersController.users,
);
router.get(
  "/:groupId/default_post_image/:imageId",
  auth.can("view group"),
  GroupImagesController.defaultPostImage,
);
router.put("/:id", auth.can("edit group"), GroupEditingController.update);
router.delete("/:id", auth.can("edit group"), GroupEditingController.remove);
router.delete(
  "/:id/delete_content",
  auth.can("edit group"),
  GroupEditingController.deleteContent,
);
router.delete(
  "/:id/anonymize_content",
  auth.can("edit group"),
  GroupEditingController.anonymizeContent,
);
router.post("/:id/clone", auth.can("edit group"), GroupCopyController.clone);
router.post(
  "/:id/cloneToCommunity/:communityId",
  auth.can("edit group"),
  GroupCopyController.cloneToCommunity,
);
router.get(
  "/:id/checkNonOpenPosts",
  auth.can("view group"),
  GroupDetailsController.hasNonOpenPosts,
);
router.get(
  "/:id/configuration",
  auth.can("view group"),
  GroupDetailsController.configuration,
);
router.get(
  "/:groupFolderId/groupFolder",
  auth.can("view group"),
  GroupDetailsController.folder,
);
router.get("/:id", auth.can("view group"), GroupDetailsController.get);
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
  auth.can("edit post"),
  GroupCopyController.merge,
);
// Moderation
router.delete(
  "/:groupId/:itemId/:itemType/:actionType/process_one_moderation_item",
  auth.can("edit group"),
  GroupModerationController.processOne,
);
router.delete(
  "/:groupId/:actionType/process_many_moderation_item",
  auth.can("edit group"),
  GroupModerationController.processMany,
);
router.get(
  "/:groupId/flagged_content",
  auth.can("edit group"),
  GroupModerationController.flagged,
);
router.get(
  "/:groupId/moderate_all_content",
  auth.can("edit group"),
  GroupModerationController.all,
);
router.get(
  "/:groupId/flagged_content_count",
  auth.can("edit group"),
  GroupModerationController.count,
);
// CAMPAIGNS
router.post(
  "/:id/campaignCreateAndStart",
  auth.can("edit group"),
  GroupMarketingController.startCampaign,
);
router.get(
  "/:groupId/:jobId/getCampaignSendStatus",
  auth.can("edit group"),
  GroupMarketingController.campaignStatus,
);
router.get(
  "/:id/getCampaigns",
  auth.can("edit group"),
  GroupMarketingController.campaigns,
);
// LISTS
router.get(
  "/:id/getList",
  auth.can("edit group"),
  GroupMarketingController.list,
);
router.put(
  "/:id/:listId/addListUsers",
  auth.can("edit group"),
  GroupMarketingController.addUsers,
);
router.get(
  "/:id/:listId/getListUsers",
  auth.can("edit group"),
  GroupMarketingController.listUsers,
);
router.post(
  "/:id/marketingTrackingOpen",
  auth.can("view group"),
  GroupMarketingController.trackOpen,
);
router.post(
  "/:id/triggerTrackingGoal",
  auth.can("view group"),
  GroupMarketingController.trackGoal,
);
router.put(
  "/:id/:pointId/adminComment",
  auth.can("edit group"),
  GroupModerationController.adminComment,
);
router.get(
  "/:groupId/survey",
  auth.can("view group"),
  GroupSurveyController.get,
);
router.post(
  "/:groupId/survey",
  auth.can("view group"),
  GroupSurveyController.submit,
);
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
router.get(
  "/:groupId/get_campaigns",
  auth.can("edit group marketing"),
  GroupCampaignsController.list,
);
router.post(
  "/:groupId/create_campaign",
  auth.can("edit group marketing"),
  GroupCampaignsController.create,
);
router.put(
  "/:groupId/:campaignId/update_campaign",
  auth.can("edit group marketing"),
  GroupCampaignsController.update,
);
router.delete(
  "/:groupId/:campaignId/delete_campaign",
  auth.can("edit group marketing"),
  GroupCampaignsController.remove,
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

export default router;
