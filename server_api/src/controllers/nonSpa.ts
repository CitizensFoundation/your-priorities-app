import { Router } from "express";
import { BotController } from "./nonSpa/BotController.js";
const router: Router = Router();
router.get("/{*splat}", BotController.get);

export default router;
