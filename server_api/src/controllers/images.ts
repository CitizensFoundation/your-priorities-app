import { Router } from "express";
import auth from "../authorization.cjs";
import { isAuthenticated } from "./images/authentication.js";
import { ImageRemovalController } from "./images/ImageRemovalController.js";
import { ImageCommentsController } from "./images/ImageCommentsController.js";
import { ImageUploadController } from "./images/ImageUploadController.js";
import { ImageContributionsController } from "./images/ImageContributionsController.js";

const router: Router = Router();

router.delete(
  "/:domainId/:imageId/deleteImageFromDomain",
  auth.can("edit domain"),
  ImageRemovalController.remove,
);
router.delete(
  "/:communityId/:imageId/deleteImageFromCommunity",
  auth.can("edit community"),
  ImageRemovalController.remove,
);
router.delete(
  "/:groupId/:imageId/deleteImageFromGroup",
  auth.can("edit group"),
  ImageRemovalController.remove,
);
router.delete(
  "/:postId/:imageId/deleteImageFromPost",
  auth.can("edit post"),
  ImageRemovalController.remove,
);
router.get(
  "/:imageId/comments",
  auth.can("view image"),
  ImageCommentsController.list,
);
router.get(
  "/:imageId/commentsCount",
  auth.can("view image"),
  ImageCommentsController.count,
);
router.post(
  "/:imageId/comment",
  auth.isLoggedInNoAnonymousCheck,
  auth.can("view image"),
  ImageCommentsController.add,
);
router.post("/", isAuthenticated, ImageUploadController.upload);
// Post User Images
router.get(
  "/:postId/user_images",
  auth.can("view post"),
  ImageContributionsController.list,
);
router.post(
  "/:postId/user_images",
  auth.can("add post user images"),
  ImageContributionsController.add,
);
router.put(
  "/:postId/user_images",
  auth.can("add post user images"),
  ImageContributionsController.update,
);
router.delete(
  "/:postId/:imageId/user_images",
  auth.can("edit post"),
  ImageContributionsController.remove,
);

export default router;
