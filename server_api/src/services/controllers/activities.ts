import { Router } from "express";
import auth from "../../authorization.cjs";
import { ActivityController } from "./activities/ActivityController.js";

const router: Router = Router();

router.get("/domains/:id", auth.can("view domain"), ActivityController.domain);
router.get(
  "/communities/:id",
  auth.can("view community"),
  ActivityController.community,
);
router.get("/groups/:id", auth.can("view group"), ActivityController.group);
router.get("/posts/:id", auth.can("view post"), ActivityController.post);

export default router;
