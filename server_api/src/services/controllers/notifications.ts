import { Router } from "express";
import auth from "../../authorization.cjs";
import { NotificationController } from "./notifications/NotificationController.js";

const router: Router = Router();

router.get("/", auth.isLoggedInNoAnonymousCheck, NotificationController.list);
router.put(
  "/markAllViewed",
  auth.isLoggedInNoAnonymousCheck,
  NotificationController.markAll,
);
router.put(
  "/setIdsViewed",
  auth.isLoggedInNoAnonymousCheck,
  NotificationController.markIds,
);

export default router;
