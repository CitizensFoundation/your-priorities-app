import { Router } from "express";
import { ExternalIdController } from "./externalIds/ExternalIdController.js";

const router: Router = Router();

router.get("/:externalId/points", ExternalIdController.points);

export default router;
