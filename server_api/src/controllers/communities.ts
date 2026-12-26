import { Router } from "express";
import { registerMembershipRoutes } from "./communities/routes/membershipRoutes.js";
import { registerPublishingRoutes } from "./communities/routes/publishingRoutes.js";
import { registerManagementRoutes } from "./communities/routes/managementRoutes.js";
import { registerAnalyticsAndReportsRoutes } from "./communities/routes/analyticsAndReportsRoutes.js";
import { registerCampaignsAndMediaRoutes } from "./communities/routes/campaignsAndMediaRoutes.js";

const router: Router = Router();
// Registration order matters for overlapping paths and parameter routes.
registerMembershipRoutes(router);
registerPublishingRoutes(router);
registerManagementRoutes(router);
registerAnalyticsAndReportsRoutes(router);
registerCampaignsAndMediaRoutes(router);
export default router;
