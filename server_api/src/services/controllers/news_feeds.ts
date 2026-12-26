import { Router } from "express";
import auth from "../../authorization.cjs";
import { NewsFeedController } from "./news_feeds/NewsFeedController.js";

const router: Router = Router();

router.get(
  "/domains/:id",
  auth.can("view domain"),
  auth.isLoggedInNoAnonymousCheck,
  NewsFeedController.domain,
);
router.get(
  "/communities/:id",
  auth.can("view community"),
  auth.isLoggedInNoAnonymousCheck,
  NewsFeedController.community,
);
router.get(
  "/groups/:id",
  auth.can("view group"),
  auth.isLoggedInNoAnonymousCheck,
  NewsFeedController.group,
);
router.get(
  "/posts/:id",
  auth.can("view post"),
  auth.isLoggedInNoAnonymousCheck,
  NewsFeedController.post,
);

export default router;
