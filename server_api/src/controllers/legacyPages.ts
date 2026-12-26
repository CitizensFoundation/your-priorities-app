import { Router } from "express";
import { LegacyRedirects } from "./legacy/LegacyRedirects.js";
const router: Router = Router();
router.get("/:id", LegacyRedirects.page);

export default router;
