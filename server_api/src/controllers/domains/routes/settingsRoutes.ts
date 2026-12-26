import type { Router } from "express";
import auth from "../../../authorization.cjs";
import { DomainDetailsController } from "../DomainDetailsController.js";
import { DomainNewsController } from "../DomainNewsController.js";
import { DomainEditingController } from "../DomainEditingController.js";

export function registerSettingsRoutes(router: Router) {
  router.get("/oldBoot", DomainDetailsController.oldBoot);
  router.get("/", DomainDetailsController.boot);
  router.get(
    "/:id/translatedText",
    auth.can("view domain"),
    DomainDetailsController.text,
  );
  router.get("/:id", auth.can("view domain"), DomainDetailsController.get);
  // Update existing domain
  router.put("/:id", auth.can("edit domain"), DomainEditingController.update);
  router.get(
    "/:id/my_domains",
    auth.can("view domain"),
    DomainDetailsController.mine,
  );
  router.post("/:id", auth.can("edit domain"), DomainEditingController.create);
  router.delete(
    "/:id",
    auth.can("edit domain"),
    DomainEditingController.remove,
  );
  router.get(":id/news", auth.can("view domain"), DomainNewsController.list);
}
