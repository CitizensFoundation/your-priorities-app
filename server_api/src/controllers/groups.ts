import { Router } from "express";
import { registerMembershipRoutes } from "./groups/routes/membershipRoutes.js";
import { registerPublishingRoutes } from "./groups/routes/publishingRoutes.js";
import { registerManagementRoutes } from "./groups/routes/managementRoutes.js";
import { registerDiscussionRoutes } from "./groups/routes/discussionRoutes.js";
import { registerModerationAndMarketingRoutes } from "./groups/routes/moderationAndMarketingRoutes.js";
import { registerAnalyticsAndTranslationsRoutes } from "./groups/routes/analyticsAndTranslationsRoutes.js";
import { registerCampaignsAndContentRoutes } from "./groups/routes/campaignsAndContentRoutes.js";

const router: Router = Router();
// Registration order matters for overlapping paths and parameter routes.
registerMembershipRoutes(router);
registerPublishingRoutes(router);
registerManagementRoutes(router);
registerDiscussionRoutes(router);
registerModerationAndMarketingRoutes(router);
registerAnalyticsAndTranslationsRoutes(router);
registerCampaignsAndContentRoutes(router);
export default router;
