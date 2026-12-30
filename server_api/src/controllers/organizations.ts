import { Router } from "express";
import auth from "../authorization.cjs";
import { OrganizationController } from "./organizations/OrganizationController.js";
import { OrganizationMembersController } from "./organizations/OrganizationMembersController.js";

const router: Router = Router();

router.get(
  "/:domainId/domainOrganizations",
  auth.can("create domainOrganization"),
  OrganizationController.list,
);
router.get("/:id", auth.can("view organization"), OrganizationController.get);
router.post(
  "/:domainId",
  auth.can("create domainOrganization"),
  OrganizationController.create,
);
router.put(
  "/:id",
  auth.can("edit organization"),
  OrganizationController.update,
);
router.delete(
  "/:id",
  auth.can("edit organization"),
  OrganizationController.remove,
);
router.delete(
  "/:organizationId/:userId/remove_user",
  auth.can("edit organization"),
  OrganizationMembersController.remove,
);
router.post(
  "/:organizationId/:userId/add_user",
  auth.can("edit organization"),
  OrganizationMembersController.add,
);

export default router;
