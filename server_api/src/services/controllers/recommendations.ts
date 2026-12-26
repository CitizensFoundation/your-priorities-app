import { Router } from "express";
import auth from "../../authorization.cjs";
import { RecommendationController } from "./recommendations/RecommendationController.js";

const router: Router = Router();

router.get(
  "/domains/:id",
  auth.can("view domain"),
  RecommendationController.domain,
);
router.get(
  "/communities/:id",
  auth.can("view community"),
  RecommendationController.community,
);
router.get(
  "/groups/:id",
  auth.can("view group"),
  RecommendationController.group,
);
router.put(
  "/groups/:id/getPostRecommendations",
  auth.can("view group"),
  RecommendationController.post,
);

export default router;
