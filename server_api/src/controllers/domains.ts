import { Router } from "express";
import { registerPublishingRoutes } from "./domains/routes/publishingRoutes.js";
import { registerSettingsRoutes } from "./domains/routes/settingsRoutes.js";
import { registerMembershipAndModerationRoutes } from "./domains/routes/membershipAndModerationRoutes.js";
import { registerAnalyticsAndCampaignsRoutes } from "./domains/routes/analyticsAndCampaignsRoutes.js";

const router: Router = Router();
// Registration order matters for overlapping paths and parameter routes.
registerPublishingRoutes(router);
registerSettingsRoutes(router);
registerMembershipAndModerationRoutes(router);
registerAnalyticsAndCampaignsRoutes(router);
export default router;
