import { Router } from "express";
import auth from "../authorization.cjs";
import { PostActivityController } from "./posts/PostActivityController.js";
import { PostStatusController } from "./posts/PostStatusController.js";
import { PostNavigationController } from "./posts/PostNavigationController.js";
import { PostDetailsController } from "./posts/PostDetailsController.js";
import { PostTranslationController } from "./posts/PostTranslationController.js";
import { PostPointsController } from "./posts/PostPointsController.js";
import { PostTranscriptsController } from "./posts/PostTranscriptsController.js";
import { PostCreationController } from "./posts/PostCreationController.js";
import { PostEditingController } from "./posts/PostEditingController.js";
import { PostRemovalController } from "./posts/PostRemovalController.js";
import { PostEndorsementsController } from "./posts/PostEndorsementsController.js";
import { PostAnalyticsController } from "./posts/PostAnalyticsController.js";
import { CollectionCampaigns } from "./shared/CollectionCampaigns.js";

const router: Router = Router();
const campaigns = new CollectionCampaigns("post");

router.delete(
  "/:postId/:activityId/delete_activity",
  auth.can("edit post"),
  PostActivityController.remove,
);
router.post(
  "/:id/status_change_no_emails",
  auth.can("send status change"),
  PostStatusController.withoutEmails,
);
router.post(
  "/:id/status_change",
  auth.can("send status change"),
  PostStatusController.update,
);
router.get(
  "/:id/navigation",
  auth.can("view post"),
  PostNavigationController.get,
);
router.get("/:id", auth.can("view post"), PostDetailsController.get);
router.get(
  "/:id/translatedSurvey",
  auth.can("view post"),
  PostTranslationController.survey,
);
router.get(
  "/:id/translatedText",
  auth.can("view post"),
  PostTranslationController.text,
);
router.get(
  "/:id/:statusId/translatedStatusText",
  auth.can("view post"),
  PostTranslationController.status,
);
router.put(
  "/:id/report",
  auth.can("vote on post"),
  PostActivityController.report,
);
router.get(
  "/:id/newPoints",
  auth.can("view post"),
  PostPointsController.recent,
);
router.get("/:id/points", auth.can("view post"), PostPointsController.list);
router.put(
  "/:id/editTranscript",
  auth.can("edit post"),
  PostTranscriptsController.edit,
);
router.post(
  "/:groupId",
  auth.can("create post"),
  PostCreationController.create,
);
router.get(
  "/:id/videoTranscriptStatus",
  auth.can("edit post"),
  PostTranscriptsController.video,
);
router.get(
  "/:id/audioTranscriptStatus",
  auth.can("edit post"),
  PostTranscriptsController.audio,
);
router.put("/:id", auth.can("edit post"), PostEditingController.update);
router.put(
  "/:id/:groupId/move",
  auth.can("edit post"),
  PostEditingController.move,
);
router.delete("/:id", auth.can("edit post"), PostRemovalController.remove);
router.delete(
  "/:id/delete_content",
  auth.can("edit post"),
  PostRemovalController.deleteContent,
);
router.delete(
  "/:id/anonymize_content",
  auth.can("edit post"),
  PostRemovalController.anonymizeContent,
);
router.post(
  "/:id/endorse",
  auth.can("vote on post"),
  PostEndorsementsController.endorse,
);
router.delete(
  "/:id/endorse",
  auth.can("vote on post"),
  PostEndorsementsController.remove,
);
router.put(
  "/:postId/plausibleStatsProxy",
  auth.can("edit post"),
  PostAnalyticsController.proxy,
);
router.get("/:postId/get_campaigns", auth.can("edit post"), campaigns.list);
router.post(
  "/:postId/create_campaign",
  auth.can("edit post"),
  campaigns.create,
);
router.put(
  "/:postId/:campaignId/update_campaign",
  auth.can("edit post"),
  campaigns.update,
);
router.delete(
  "/:postId/:campaignId/delete_campaign",
  auth.can("edit post"),
  campaigns.remove,
);

export default router;
