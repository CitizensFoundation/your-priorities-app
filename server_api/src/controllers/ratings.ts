import { Router } from "express";
import auth from "../authorization.cjs";
import { RatingController } from "./ratings/RatingController.js";

const router: Router = Router();

router.post(
  "/:post_id/:type_index",
  auth.can("rate post"),
  RatingController.save,
);
router.delete(
  "/:post_id/:type_index",
  auth.can("rate post"),
  RatingController.remove,
);
router.get(
  "/:post_id/:custom_rating_index/translatedText",
  auth.can("rate post"),
  RatingController.translate,
);

export default router;
