import { Router } from "express";
import auth from "../authorization.cjs";
import { BulkStatusUpdateController } from "./bulkStatusUpdates/BulkStatusUpdateController.js";

const router: Router = Router();

router.get(
  "/:communityId",
  auth.can("edit bulkStatusUpdate"),
  BulkStatusUpdateController.list,
);
router.post(
  "/:communityId",
  auth.can("create bulkStatusUpdate"),
  BulkStatusUpdateController.create,
);
router.put(
  "/:communityId/:id/perform_bulk_status_update",
  auth.can("edit bulkStatusUpdate"),
  BulkStatusUpdateController.perform,
);
router.put(
  "/:id",
  auth.can("edit bulkStatusUpdate"),
  BulkStatusUpdateController.rename,
);
router.put(
  "/:id/sendTest",
  auth.can("edit bulkStatusUpdate"),
  BulkStatusUpdateController.sendTest,
);
router.put(
  "/:communityId/:id/updateConfig",
  auth.can("edit bulkStatusUpdate"),
  BulkStatusUpdateController.updateConfig,
);
router.delete(
  "/:communityId/:id",
  auth.can("edit bulkStatusUpdate"),
  BulkStatusUpdateController.remove,
);

export default router;
