import { Router } from "express";
import auth from "../authorization.cjs";
import { PointReportsController } from "./points/PointReportsController.js";
import { PointCommentsController } from "./points/PointCommentsController.js";
import { PointEditingController } from "./points/PointEditingController.js";
import { PointTranslationController } from "./points/PointTranslationController.js";
import { PointTranscriptsController } from "./points/PointTranscriptsController.js";
import { PointCreationController } from "./points/PointCreationController.js";
import { PointQualityController } from "./points/PointQualityController.js";
import { PointPreviewController } from "./points/PointPreviewController.js";

const router: Router = Router();

router.put(
  "/:id/report",
  auth.can("vote on point"),
  PointReportsController.report,
);
router.get(
  "/:parentPointId/comments",
  auth.can("view point"),
  PointCommentsController.list,
);
router.get(
  "/:parentPointId/commentsCount",
  auth.can("view point"),
  PointCommentsController.count,
);
router.post(
  "/:parentPointId/comment",
  auth.isLoggedInNoAnonymousCheck,
  auth.can("add to point"),
  PointCommentsController.add,
);
router.put("/:pointId", auth.can("edit point"), PointEditingController.update);
router.get(
  "/:id/translatedText",
  auth.can("view point"),
  PointTranslationController.text,
);
router.get(
  "/:id/videoTranscriptStatus",
  auth.can("view point"),
  PointTranscriptsController.video,
);
router.get(
  "/:id/audioTranscriptStatus",
  auth.can("view point"),
  PointTranscriptsController.audio,
);
router.post(
  "/:groupId",
  auth.can("create point"),
  PointCreationController.create,
);
router.delete("/:id", auth.can("delete point"), PointEditingController.remove);
router.post(
  "/:id/pointQuality",
  auth.can("vote on point"),
  PointQualityController.rate,
);
router.delete(
  "/:id/pointQuality",
  auth.can("vote on point"),
  PointQualityController.remove,
);
router.get(
  "/url_preview",
  auth.isLoggedInNoAnonymousCheck,
  PointPreviewController.preview,
);

export default router;
