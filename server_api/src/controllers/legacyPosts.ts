import { Router } from "express";
import { LegacyRedirects } from "./legacy/LegacyRedirects.js";
const router: Router = Router();
router.get("/:id", LegacyRedirects.post);

export default router;
