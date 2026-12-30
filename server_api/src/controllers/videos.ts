import { Router } from "express";
import auth from "../authorization.cjs";
import { VideoController } from "./media/VideoController.js";
const router: Router = Router();
router.get("/hasVideoUploadSupport", VideoController.support);
router.put("/videoView", VideoController.view);
router.put(
  "/:postId/completeAndAddToPost",
  auth.can("edit post"),
  VideoController.attachToPost,
);
router.put(
  "/:groupId/completeAndAddToGroup",
  auth.can("edit group"),
  VideoController.attach,
);
router.put(
  "/:communityId/completeAndAddToCommunity",
  auth.can("edit community"),
  VideoController.attach,
);
router.put(
  "/:domainId/completeAndAddToDomain",
  auth.can("edit domain"),
  VideoController.attach,
);
router.delete(
  "/:domainId/:videoId/deleteVideoFromDomain",
  auth.can("edit domain"),
  VideoController.remove,
);
router.delete(
  "/:communityId/:videoId/deleteVideoFromCommunity",
  auth.can("edit community"),
  VideoController.remove,
);
router.delete(
  "/:groupId/:videoId/deleteVideoFromGroup",
  auth.can("edit group"),
  VideoController.remove,
);
router.post(
  "/:groupId/createAndGetPreSignedUploadUrl",
  auth.can("create media"),
  VideoController.signUpload,
);
router.post(
  "/createAndGetPreSignedUploadUrlLoggedIn",
  auth.isLoggedInNoAnonymousCheck,
  VideoController.signUpload,
);
router.post(
  "/:groupId/:videoId/startTranscoding",
  auth.can("create media"),
  VideoController.start,
);
router.post(
  "/:videoId/startTranscodingLoggedIn",
  auth.isLoggedInNoAnonymousCheck,
  VideoController.start,
);
router.get("/:videoId/formatsAndImages", VideoController.preview);
router.put("/:videoId/setVideoCover", VideoController.setCover);
router.put("/:videoId/getTranscodingJobStatus", VideoController.status);

export default router;
