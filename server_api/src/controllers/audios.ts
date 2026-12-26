import { Router } from "express";
import auth from "../authorization.cjs";
import { AudioController } from "./media/AudioController.js";
const router: Router = Router();
router.get("/hasAudioUploadSupport", AudioController.support);
router.put("/audioListen", AudioController.listen);
router.put(
  "/:postId/completeAndAddToPost",
  auth.can("edit post"),
  AudioController.attachToPost,
);
router.post(
  "/:groupId/createAndGetPreSignedUploadUrl",
  auth.can("create media"),
  AudioController.signUpload,
);
router.post(
  "/createAndGetPreSignedUploadUrlLoggedIn",
  auth.isLoggedInNoAnonymousCheck,
  AudioController.signUpload,
);
router.post(
  "/:groupId/:audioId/startTranscoding",
  auth.can("create media"),
  AudioController.start,
);
router.post(
  "/:audioId/startTranscodingLoggedIn",
  auth.isLoggedInNoAnonymousCheck,
  AudioController.start,
);
router.put("/:audioId/getTranscodingJobStatus", AudioController.status);

export default router;
